import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { type Character, characterInput, type PromptInput, promptInput, type SavedPrompt } from '../../shared/api';
import { assemblePrompt, type Parts } from '../../shared/assemble';
import { type CatalogBlock, SLOTS, type Slot } from '../../shared/selection';
import { signedIn } from '../auth';
import { readContent, toBlock } from '../content';
import { ApiError, type Env, notFound, readId, readJson } from '../context';
import type { Db, Tx } from '../db';
import { blocks, changed, characters, contentGroups, insertedId, savedPrompts } from '../schema';

const MAX_CHARACTERS = 200;
const MAX_PROMPTS = 1000;

export const contentRoutes = new Hono<Env>().use(signedIn).get('/', async (c) => c.json(await readContent(c.get('db'))));

// --- Characters ---

const toCharacter = (row: typeof characters.$inferSelect): Character => ({
  id: row.id,
  name: row.name,
  tag: row.tag,
  gender: row.gender,
  hair: row.hair,
  eyes: row.eyes,
  extraTags: row.extraTags,
  updatedAt: row.updatedAt.toISOString(),
});

/** Every query names the owner. A row of someone else looks the same as no row. */
const ownCharacter = (userId: number, id?: number) =>
  and(eq(characters.userId, userId), isNull(characters.deletedAt), id === undefined ? undefined : eq(characters.id, id));

async function readCharacter(db: Db, userId: number, id: number) {
  const [row] = await db.select().from(characters).where(ownCharacter(userId, id));
  if (!row) throw notFound();
  return toCharacter(row);
}

export const characterRoutes = new Hono<Env>()
  .use(signedIn)
  .get('/', async (c) => {
    const rows = await c.get('db').select().from(characters).where(ownCharacter(c.get('user').id)).orderBy(characters.name, characters.id);
    return c.json(rows.map(toCharacter));
  })
  .post('/', async (c) => {
    const input = await readJson(c, characterInput);
    const db = c.get('db');
    const userId = c.get('user').id;
    const [total] = await db.select({ n: count() }).from(characters).where(ownCharacter(userId));
    if (total!.n >= MAX_CHARACTERS) throw new ApiError(409, 'limit_reached');
    const id = insertedId(await db.insert(characters).values({ ...input, userId }));
    return c.json(await readCharacter(db, userId, id), 201);
  })
  .put('/:id', async (c) => {
    const [id, userId, db] = [readId(c), c.get('user').id, c.get('db')];
    const input = await readJson(c, characterInput);
    await db.update(characters).set(input).where(ownCharacter(userId, id));
    return c.json(await readCharacter(db, userId, id));
  })
  .delete('/:id', async (c) => {
    const result = await c.get('db').update(characters).set({ deletedAt: new Date() }).where(ownCharacter(c.get('user').id, readId(c)));
    if (!changed(result)) throw notFound();
    return c.body(null, 204);
  });

// --- Saved prompts ---

const ownPrompt = (userId: number, id?: number) =>
  and(eq(savedPrompts.userId, userId), isNull(savedPrompts.deletedAt), id === undefined ? undefined : eq(savedPrompts.id, id));

type PartIds = Record<`${Slot}Id`, number | null>;

async function toPrompts(tx: Tx, rows: (typeof savedPrompts.$inferSelect)[]): Promise<SavedPrompt[]> {
  const ids = [...new Set(rows.flatMap((row) => SLOTS.map((slot) => row[`${slot}Id`]).filter((id) => id !== null)))];
  const found = ids.length ? await tx.select({ id: blocks.id, slug: blocks.slug }).from(blocks).where(inArray(blocks.id, ids)) : [];
  const slugs = new Map(found.map((b) => [b.id, b.slug]));
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    parts: Object.fromEntries(
      SLOTS.flatMap((slot) => {
        const slug = slugs.get(row[`${slot}Id`] ?? 0);
        return slug ? [[slot, slug]] : [];
      }),
    ),
    character: { ...row.character, tag: row.character.tag ?? '' },
    extraTags: row.extraTags,
    positivePrompt: row.positivePrompt,
    negativePrompt: row.negativePrompt,
    mode: row.mode,
    customText: row.customText,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/**
 * Turns the input into a row, with the full text as it reads now.
 * An archived part is only allowed where the prompt already had it.
 */
async function toRow(tx: Tx, input: PromptInput, before?: PartIds) {
  const slugs = SLOTS.flatMap((slot) => input.parts[slot] ?? []);
  const rows = slugs.length
    ? await tx
        .select({ block: blocks, group: contentGroups.slug, gender: contentGroups.gender })
        .from(blocks)
        .leftJoin(contentGroups, eq(contentGroups.id, blocks.groupId))
        .where(inArray(blocks.slug, slugs))
    : [];
  const ids: Partial<PartIds> = {};
  const parts: Partial<Record<Slot, CatalogBlock>> = {};
  for (const slot of SLOTS) {
    const slug = input.parts[slot];
    const row = slug ? rows.find((r) => r.block.slug === slug) : undefined;
    if (slug && row?.block.kind !== slot) throw new ApiError(422, 'unknown_part', slot);
    if (row?.block.deletedAt && before?.[`${slot}Id`] !== row.block.id) throw new ApiError(422, 'archived_part', slot);
    if (row?.gender && row.gender !== input.character.gender) throw new ApiError(422, 'wrong_gender', slot);
    ids[`${slot}Id`] = row?.block.id ?? null;
    if (row) parts[slot] = toBlock(row.block, row.group);
  }
  const { title, character, extraTags, negativePrompt, mode, customText } = input;
  const positivePrompt = customText ?? assemblePrompt({ character, parts: parts as Parts, extraTags }).text;
  return { title, character, extraTags, positivePrompt, negativePrompt, mode, customText, ...(ids as PartIds) };
}

async function readPrompt(db: Db, userId: number, id: number): Promise<SavedPrompt> {
  const [prompt] = await toPrompts(db, await db.select().from(savedPrompts).where(ownPrompt(userId, id)));
  if (!prompt) throw notFound();
  return prompt;
}

export const promptRoutes = new Hono<Env>()
  .use(signedIn)
  .get('/', async (c) => {
    const db = c.get('db');
    const rows = await db.select().from(savedPrompts).where(ownPrompt(c.get('user').id)).orderBy(desc(savedPrompts.updatedAt), desc(savedPrompts.id));
    return c.json(await toPrompts(db, rows));
  })
  .get('/:id', async (c) => c.json(await readPrompt(c.get('db'), c.get('user').id, readId(c))))
  .post('/', async (c) => {
    const input = await readJson(c, promptInput);
    const db = c.get('db');
    const userId = c.get('user').id;
    const [total] = await db.select({ n: count() }).from(savedPrompts).where(ownPrompt(userId));
    if (total!.n >= MAX_PROMPTS) throw new ApiError(409, 'limit_reached');
    const id = insertedId(await db.insert(savedPrompts).values({ userId, ...(await toRow(db, input)) }));
    return c.json(await readPrompt(db, userId, id), 201);
  })
  .put('/:id', async (c) => {
    const [id, userId, db] = [readId(c), c.get('user').id, c.get('db')];
    const input = await readJson(c, promptInput);
    const [before] = await db.select().from(savedPrompts).where(ownPrompt(userId, id));
    if (!before) throw notFound();
    await db
      .update(savedPrompts)
      .set(await toRow(db, input, before))
     .where(ownPrompt(userId, id));
    return c.json(await readPrompt(db, userId, id));
  })
  .delete('/:id', async (c) => {
    const result = await c.get('db').update(savedPrompts).set({ deletedAt: new Date() }).where(ownPrompt(c.get('user').id, readId(c)));
    if (!changed(result)) throw notFound();
    return c.body(null, 204);
  });
