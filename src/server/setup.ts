import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import type { RowDataPacket } from 'mysql2';
import { type Seed, seedSchema } from '../shared/content';
import { type Database, type Db, pingDb } from './db';
import { blocks, contentGroups, images } from './schema';
import { createViews } from './views';

const LOCK = 'promptbuilder_setup';
const LOCK_SECONDS = 120;

/** Adds what is missing. Rows that exist are never touched, so edits and archived parts stay as they are. */
export async function insertMissing(db: Db, seed: Seed) {
  await db.transaction(async (tx) => {
    const insert = async <T>(rows: T[], add: (batch: T[]) => Promise<unknown>) => {
      for (let i = 0; i < rows.length; i += 100) await add(rows.slice(i, i + 100));
    };
    const idBySlug = (rows: { id: number; slug: string }[]) => new Map(rows.map((r) => [r.slug, r.id]));
    const readGroups = async () => idBySlug(await tx.select({ id: contentGroups.id, slug: contentGroups.slug }).from(contentGroups));
    const readBlocks = async () => idBySlug(await tx.select({ id: blocks.id, slug: blocks.slug }).from(blocks));

    let groupIds = await readGroups();
    await insert(seed.groups.filter((g) => !groupIds.has(g.slug)), (b) => tx.insert(contentGroups).values(b));
    groupIds = await readGroups();

    let blockIds = await readBlocks();
    await insert(
      seed.blocks.filter((b) => !blockIds.has(b.slug)),
      (batch) => tx.insert(blocks).values(batch.map(({ group, ...b }) => ({ ...b, groupId: group ? groupIds.get(group)! : null }))),
    );
    blockIds = await readBlocks();

    const known = new Set((await tx.select({ path: images.path }).from(images).where(eq(images.source, 'static'))).map((i) => i.path));
    await insert(
      seed.images.filter((i) => !known.has(i.id)),
      (batch) =>
        tx.insert(images).values(
          batch.map((i) => ({
            source: 'static' as const,
            path: i.id,
            width: i.width,
            height: i.height,
            blockId: i.block ? blockIds.get(i.block)! : null,
            isPrimary: !!i.block,
          })),
        ),
    );
  });
}

/** Brings tables and content up to date. A lock keeps two starting servers from doing this at once. */
export async function setUpDatabase(database: Database, { migrations = './drizzle', seedFile = './content/seed.json' } = {}) {
  for (let tries = 1; !(await pingDb(database)); tries += 1) {
    if (tries >= 30) throw new Error('The database did not answer within a minute');
    await wait(2000);
  }
  const seed = seedSchema.parse(JSON.parse(await readFile(seedFile, 'utf8')));
  const connection = await database.pool.getConnection();
  try {
    const [[lock]] = await connection.query<RowDataPacket[]>('SELECT GET_LOCK(?, ?) AS ok', [LOCK, LOCK_SECONDS]);
    if (lock?.ok !== 1) throw new Error('Another server is still setting up the database');
    try {
      await migrate(drizzle({ client: connection }), { migrationsFolder: migrations });
      await insertMissing(database.db, seed);
      await createViews(connection);
    } finally {
      await connection.query('SELECT RELEASE_LOCK(?)', [LOCK]);
    }
  } finally {
    connection.release();
  }
}
