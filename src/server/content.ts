import { asc, count, eq, isNotNull, isNull, and } from 'drizzle-orm';
import type { AdminBlock, Content, ContentImage } from '../shared/api';
import { type Block, blockSchema, type ContentGroup, groupSchema } from '../shared/content';
import { type CatalogBlock, SLOTS, type Slot } from '../shared/selection';
import type { Tx } from './db';
import { blocks, contentGroups, images, savedPrompts } from './schema';

export const PART_COLUMNS = {
  shot: savedPrompts.shotId,
  pose: savedPrompts.poseId,
  gesture: savedPrompts.gestureId,
  expression: savedPrompts.expressionId,
  outfit: savedPrompts.outfitId,
  background: savedPrompts.backgroundId,
} as const satisfies Record<Slot, unknown>;

type BlockRow = typeof blocks.$inferSelect;

export function toBlock(row: BlockRow, group: string | null): CatalogBlock {
  const { kind, slug, code, title, description, payload, sort } = row;
  return { ...({ kind, slug, code, title, description, payload, sort, group } as Block), archived: !!row.deletedAt };
}

export async function readGroups(tx: Tx): Promise<ContentGroup[]> {
  const rows = await tx.select().from(contentGroups).where(isNull(contentGroups.deletedAt)).orderBy(asc(contentGroups.sort), asc(contentGroups.id));
  return rows.map((row) => groupSchema.parse(row));
}

export async function readBlocks(tx: Tx): Promise<{ row: BlockRow; block: CatalogBlock }[]> {
  const rows = await tx
    .select({ row: blocks, group: contentGroups.slug })
    .from(blocks)
    .leftJoin(contentGroups, eq(contentGroups.id, blocks.groupId))
    .orderBy(asc(contentGroups.sort), asc(blocks.sort), asc(blocks.id));
  return rows.map(({ row, group }) => ({ row, block: toBlock(row, group) }));
}

const imageColumns = {
  id: images.id,
  source: images.source,
  path: images.path,
  width: images.width,
  height: images.height,
  block: blocks.slug,
  isPrimary: images.isPrimary,
};
const selectImages = (tx: Tx) => tx.select(imageColumns).from(images).leftJoin(blocks, eq(blocks.id, images.blockId));

export const readAssignedImages = (tx: Tx): Promise<ContentImage[]> =>
  selectImages(tx).where(and(isNull(images.deletedAt), isNotNull(images.blockId))).orderBy(asc(images.id));
export const readAllImages = (tx: Tx): Promise<ContentImage[]> => selectImages(tx).where(isNull(images.deletedAt)).orderBy(asc(images.id));
export async function readImage(tx: Tx, id: number): Promise<ContentImage | undefined> {
  return (await selectImages(tx).where(and(eq(images.id, id), isNull(images.deletedAt))))[0];
}

export async function readContent(tx: Tx): Promise<Content> {
  const [groups, all, assigned] = [await readGroups(tx), await readBlocks(tx), await readAssignedImages(tx)];
  return { groups, blocks: all.map((b) => b.block), images: assigned };
}

/** How many saved prompts follow each part. Custom prompts keep their own text, so they do not count. */
async function readUsage(tx: Tx): Promise<Map<number, number>> {
  const usage = new Map<number, number>();
  for (const slot of SLOTS) {
    const column = PART_COLUMNS[slot];
    const rows = await tx
      .select({ id: column, prompts: count() })
      .from(savedPrompts)
      .where(and(isNull(savedPrompts.deletedAt), eq(savedPrompts.mode, 'auto'), isNotNull(column)))
      .groupBy(column);
    for (const { id, prompts } of rows) if (id) usage.set(id, prompts);
  }
  return usage;
}

export async function readAdminBlocks(tx: Tx): Promise<AdminBlock[]> {
  const usage = await readUsage(tx);
  return (await readBlocks(tx)).map(({ row, block }) => ({
    ...block,
    updatedAt: row.updatedAt.toISOString(),
    usedBy: usage.get(row.id) ?? 0,
  }));
}

/** Checks a block as a whole, including that the payload fits the kind. */
export const checkBlock = (block: unknown) => blockSchema.safeParse(block);
