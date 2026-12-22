import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, asc, eq, isNull, max, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  type AccountLink,
  type AdminBlock,
  type AdminContent,
  type AdminUser,
  archiveBlockInput,
  assignImageInput,
  createBlockInput,
  createUserInput,
  deleteUserInput,
  updateBlockInput,
  updateUserInput,
} from '../../shared/api';
import { IMAGE_MAX_BYTES, IMAGE_MAX_SIDE } from '../../shared/constants';
import { slugify } from '../../shared/slug';
import { adminOnly, createLink, lockAdmins, signedIn } from '../auth';
import { checkBlock, readAdminBlocks, readAllImages, readGroups, readImage } from '../content';
import { ApiError, type Env, notFound, readId, readJson } from '../context';
import { type Db, isDuplicate, type Tx } from '../db';
import { linkMail } from '../mail';
import { authTokens, blocks, changed, contentGroups, images, insertedId, sessions, users } from '../schema';
import { webpSize } from '../webp';

type UserRow = typeof users.$inferSelect;
const toUser = (row: UserRow): AdminUser => ({
  id: row.id,
  email: row.email,
  name: row.name,
  role: row.role,
  status: row.deletedAt ? 'deactivated' : row.passwordHash ? 'active' : 'invited',
  lastSignInAt: row.lastSignInAt?.toISOString() ?? null,
});

async function getUser(tx: Tx, id: number): Promise<UserRow> {
  const [row] = await tx.select().from(users).where(eq(users.id, id));
  if (!row) throw notFound();
  return row;
}

/** Refuses to remove the last admin who can sign in. */
async function keepAnAdmin(tx: Tx, id: number) {
  const admins = await lockAdmins(tx);
  if (admins.length === 1 && admins[0] === id) throw new ApiError(409, 'last_admin');
}

const userRoutes = new Hono<Env>()
  .get('/', async (c) => c.json((await c.get('db').select().from(users).orderBy(asc(users.name), asc(users.id))).map(toUser)))
  .post('/', async (c) => {
    const input = await readJson(c, createUserInput);
    const { db, config, mailer } = c.var;
    const { user, link } = await db
      .transaction(async (tx) => {
        const created = await getUser(tx, insertedId(await tx.insert(users).values(input)));
        return { user: created, link: await createLink(tx, config, created) };
      })
      .catch((error: unknown) => {
        throw isDuplicate(error) ? new ApiError(409, 'email_taken') : error;
      });
    const emailed = await mailer.send(linkMail(user.email, link.purpose, link.url));
    return c.json({ user: toUser(user), link: { ...link, emailed } }, 201);
  })
  .post('/:id/link', async (c) => {
    const { db, config, mailer } = c.var;
    const user = await getUser(db, readId(c));
    if (user.deletedAt) throw notFound();
    const link = await db.transaction((tx) => createLink(tx, config, user));
    return c.json<AccountLink>({ ...link, emailed: await mailer.send(linkMail(user.email, link.purpose, link.url)) });
  })
  .put('/:id', async (c) => {
    const id = readId(c);
    const input = await readJson(c, updateUserInput);
    return c.json(
      await c.get('db').transaction(async (tx) => {
        if (input.role !== 'admin') await keepAnAdmin(tx, id);
        await tx.update(users).set(input).where(eq(users.id, id));
        return toUser(await getUser(tx, id));
      }),
    );
  })
  .post('/:id/deactivate', async (c) => {
    const id = readId(c);
    return c.json(
      await c.get('db').transaction(async (tx) => {
        await keepAnAdmin(tx, id);
        await tx.update(users).set({ deletedAt: new Date() }).where(and(eq(users.id, id), isNull(users.deletedAt)));
        await tx.delete(sessions).where(eq(sessions.userId, id));
        await tx.delete(authTokens).where(eq(authTokens.userId, id));
        return toUser(await getUser(tx, id));
      }),
    );
  })
  .post('/:id/restore', async (c) => {
    const id = readId(c);
    await c.get('db').update(users).set({ deletedAt: null }).where(eq(users.id, id));
    return c.json(toUser(await getUser(c.get('db'), id)));
  })
  /** Removes the account with its characters and prompts for good. Only for deactivated accounts. */
  .delete('/:id', async (c) => {
    const id = readId(c);
    const { email } = await readJson(c, deleteUserInput);
    await c.get('db').transaction(async (tx) => {
      const user = await getUser(tx, id);
      if (!user.deletedAt) throw new ApiError(409, 'not_deactivated');
      if (user.email !== email) throw new ApiError(400, 'invalid_input', 'email: does not match this account');
      await tx.delete(users).where(eq(users.id, id));
    });
    return c.body(null, 204);
  });

// --- Content ---

const LETTERS = { shot: 'S', pose: 'A', gesture: 'B', expression: 'C' } as const;

async function getAdminBlock(tx: Tx, slug: string): Promise<AdminBlock> {
  const block = (await readAdminBlocks(tx)).find((b) => b.slug === slug);
  if (!block) throw notFound();
  return block;
}

/** Adds a random ending, so a name can be used again after its part was archived. */
const newSlug = (kind: string, title: string) =>
  `${kind}/${slugify(title).slice(0, 100).replace(/-$/, '') || 'part'}-${randomBytes(4).toString('hex')}`;

async function checkShotCodes(tx: Tx, payload: unknown) {
  const { pose, gesture, expression } = payload as { pose: string; gesture: string; expression: string | null };
  const known = new Set((await tx.select({ code: blocks.code }).from(blocks)).map((b) => b.code));
  for (const code of [pose, gesture, expression]) if (code && !known.has(code)) throw new ApiError(422, 'unknown_part', code);
}

const adminContentRoutes = new Hono<Env>()
  .get('/', async (c) => {
    const db = c.get('db');
    return c.json<AdminContent>({ groups: await readGroups(db), blocks: await readAdminBlocks(db) });
  })
  .post('/', async (c) => {
    const input = await readJson(c, createBlockInput);
    const { title, description, kind, payload } = input;
    const block = await c.get('db').transaction(async (tx) => {
      // One addition at a time, so two admins never get the same code.
      await tx.select({ id: blocks.id }).from(blocks).orderBy(asc(blocks.id)).limit(1).for('update');
      let groupId: number | null = null;
      if ('newGroup' in input) {
        const [last] = await tx.select({ sort: max(contentGroups.sort) }).from(contentGroups).where(eq(contentGroups.kind, 'location'));
        groupId = insertedId(
          await tx.insert(contentGroups).values({
            kind: 'location',
            slug: newSlug('location', input.newGroup),
            title: input.newGroup,
            sort: (last?.sort ?? 0) + 1,
          }),
        );
      } else if ('group' in input) {
        const wanted = kind === 'outfit' ? 'outfit' : 'location';
        const [group] = await tx.select().from(contentGroups).where(eq(contentGroups.slug, input.group));
        if (group?.kind !== wanted) throw new ApiError(422, 'unknown_part', 'group');
        groupId = group.id;
      }
      if (kind === 'shot') await checkShotCodes(tx, payload);
      const [last] = await tx
        .select({ sort: max(blocks.sort) })
        .from(blocks)
        .where(and(eq(blocks.kind, kind), groupId ? eq(blocks.groupId, groupId) : undefined))
        .for('update');
      const sort = (last?.sort ?? 0) + 1;
      if (kind in LETTERS && sort > 99) throw new ApiError(409, 'limit_reached');
      const code = kind in LETTERS ? `${LETTERS[kind as keyof typeof LETTERS]}-${String(sort).padStart(2, '0')}` : null;
      const slug = newSlug(kind, title);
      await tx.insert(blocks).values({ kind, groupId, slug, code, title, description, payload, sort });
      return getAdminBlock(tx, slug);
    });
    return c.json(block, 201);
  })
  .put('/', async (c) => {
    const { slug, title, description, payload, updatedAt } = await readJson(c, updateBlockInput);
    return c.json(
      await c.get('db').transaction(async (tx) => {
        const before = await getAdminBlock(tx, slug);
        const checked = checkBlock({ ...before, title, description, payload });
        if (!checked.success) {
          const issue = checked.error.issues[0];
          throw new ApiError(400, 'invalid_input', issue && `${issue.path.join('.')}: ${issue.message}`);
        }
        if (checked.data.kind === 'shot') await checkShotCodes(tx, checked.data.payload);
        const result = await tx
          .update(blocks)
          .set({ title, description, payload: checked.data.payload })
          .where(and(eq(blocks.slug, slug), eq(blocks.updatedAt, new Date(updatedAt))));
        if (!changed(result)) throw new ApiError(409, 'changed_elsewhere');
        return getAdminBlock(tx, slug);
      }),
    );
  })
  .post('/archive', async (c) => {
    const { slug, archived } = await readJson(c, archiveBlockInput);
    const db = c.get('db');
    await db.update(blocks).set({ deletedAt: archived ? new Date() : null }).where(eq(blocks.slug, slug));
    return c.json(await getAdminBlock(db, slug));
  });

// --- Images ---

async function getImage(db: Tx, id: number) {
  const image = await readImage(db, id);
  if (!image) throw notFound();
  return image;
}

/** Every background with images has exactly one primary image. */
async function choosePrimary(tx: Tx, blockId: number, preferred?: number) {
  const rows = await tx
    .select({ id: images.id, isPrimary: images.isPrimary })
    .from(images)
    .where(and(eq(images.blockId, blockId), isNull(images.deletedAt)))
    .orderBy(asc(images.id))
    .for('update');
  const primary = preferred ?? rows.find((r) => r.isPrimary)?.id ?? rows[0]?.id;
  if (primary === undefined) return;
  await tx.update(images).set({ isPrimary: false }).where(and(eq(images.blockId, blockId), ne(images.id, primary)));
  await tx.update(images).set({ isPrimary: true }).where(eq(images.id, primary));
}

export const uploadPath = (dir: string, name: string) => path.join(path.resolve(dir), `${name}.webp`);

const imageRoutes = new Hono<Env>()
  .get('/', async (c) => c.json(await readAllImages(c.get('db'))))
  .post(
    '/',
    bodyLimit({
      maxSize: IMAGE_MAX_BYTES,
      onError: () => {
        throw new ApiError(413, 'too_large');
      },
    }),
    async (c) => {
      const data = Buffer.from(await c.req.arrayBuffer());
      const size = webpSize(data);
      if (!size || !size.width || !size.height || Math.max(size.width, size.height) > IMAGE_MAX_SIDE) throw new ApiError(422, 'invalid_image');
      const name = randomBytes(16).toString('hex');
      const file = uploadPath(c.get('config').UPLOAD_DIR, name);
      await mkdir(path.dirname(file), { recursive: true });
      // Written under another name first, so a broken upload never looks complete.
      await writeFile(`${file}.tmp`, data, { flag: 'wx' });
      await rename(`${file}.tmp`, file);
      try {
        const id = insertedId(await c.get('db').insert(images).values({ source: 'upload', path: name, ...size }));
        return c.json(await getImage(c.get('db'), id), 201);
      } catch (error) {
        await rm(file, { force: true });
        throw error;
      }
    },
  )
  .put('/:id', async (c) => {
    const id = readId(c);
    const { block, isPrimary } = await readJson(c, assignImageInput);
    return c.json(
      await (c.get('db') as Db).transaction(async (tx) => {
        const [before] = await tx.select().from(images).where(and(eq(images.id, id), isNull(images.deletedAt))).for('update');
        if (!before) throw notFound();
        const [target] = block ? await tx.select().from(blocks).where(eq(blocks.slug, block)) : [];
        if (block && target?.kind !== 'background') throw new ApiError(422, 'unknown_part', 'block');
        const blockId = target?.id ?? null;
        const moved = before.blockId !== blockId;
        await tx.update(images).set({ blockId, ...(moved ? { isPrimary: false } : {}) }).where(eq(images.id, id));
        if (moved && before.blockId) await choosePrimary(tx, before.blockId);
        if (blockId) await choosePrimary(tx, blockId, isPrimary ? id : undefined);
        return getImage(tx, id);
      }),
    );
  })
  /** The file stays on disk, so an image removed by mistake can be brought back. */
  .delete('/:id', async (c) => {
    const id = readId(c);
    await c.get('db').transaction(async (tx) => {
      const [before] = await tx.select().from(images).where(and(eq(images.id, id), isNull(images.deletedAt))).for('update');
      if (!before) throw notFound();
      await tx.update(images).set({ deletedAt: new Date(), isPrimary: false }).where(eq(images.id, id));
      if (before.blockId) await choosePrimary(tx, before.blockId);
    });
    return c.body(null, 204);
  });

export const adminRoutes = new Hono<Env>()
  .use(signedIn, adminOnly)
  .route('/users', userRoutes)
  .route('/content', adminContentRoutes)
  .route('/images', imageRoutes);
