import type { BlockOf, Parts } from './assemble';
import type { Block, BlockKind, ContentGroup, Gender } from './content';

export const SLOTS = ['shot', 'pose', 'gesture', 'expression', 'outfit', 'background'] as const satisfies readonly BlockKind[];
export type Slot = (typeof SLOTS)[number];
/** Slots a shot suggests a part for. */
const SUGGESTED = ['pose', 'gesture', 'expression'] as const;

/** Archived parts stay in prompts that use them, but are never offered or picked. */
export type CatalogBlock = Block & { archived?: boolean };

export interface Selection {
  parts: Partial<Record<Slot, string>>;
  locked: readonly Slot[];
  /** Pose, gesture and expression the person chose, which a new shot must not replace. */
  chosen: readonly Slot[];
}
export const EMPTY_SELECTION: Selection = { parts: {}, locked: [], chosen: [] };

export class Catalog {
  private readonly bySlug: Map<string, CatalogBlock>;
  private readonly byCode: Map<string, CatalogBlock>;
  private readonly groups: Map<string, ContentGroup>;

  constructor(blocks: readonly CatalogBlock[], groups: readonly ContentGroup[]) {
    this.bySlug = new Map(blocks.map((b) => [b.slug, b]));
    this.byCode = new Map(blocks.flatMap((b) => (b.code ? [[b.code, b] as const] : [])));
    this.groups = new Map(groups.map((g) => [g.slug, g]));
  }

  get<K extends Slot>(kind: K, slug: string | undefined): BlockOf<K> | undefined {
    const block = slug ? this.bySlug.get(slug) : undefined;
    return block?.kind === kind ? (block as BlockOf<K>) : undefined;
  }

  group(block: Block): ContentGroup | undefined {
    return block.group ? this.groups.get(block.group) : undefined;
  }

  /** Parts that can be chosen now. Outfits are limited to the character's gender. */
  options<K extends Slot>(kind: K, gender: Gender): BlockOf<K>[] {
    return [...this.bySlug.values()].filter(
      (b) => b.kind === kind && !b.archived && (kind !== 'outfit' || this.group(b)?.gender === gender),
    ) as BlockOf<K>[];
  }

  suggestion(code: string | null): string | undefined {
    const block = code ? this.byCode.get(code) : undefined;
    return block && !block.archived ? block.slug : undefined;
  }

  parts(selection: Selection): Parts {
    return Object.fromEntries(SLOTS.map((slot) => [slot, this.get(slot, selection.parts[slot]) ?? null]));
  }
}

export function choosePart(selection: Selection, catalog: Catalog, slot: Slot, slug: string): Selection {
  const parts = { ...selection.parts, [slot]: slug };
  if (slot === 'shot') {
    const shot = catalog.get('shot', slug);
    for (const target of SUGGESTED) {
      if (selection.locked.includes(target) || selection.chosen.includes(target)) continue;
      const suggested = catalog.suggestion(shot?.payload[target] ?? null);
      if (suggested) parts[target] = suggested;
    }
    return { ...selection, parts };
  }
  const isSuggested = (SUGGESTED as readonly Slot[]).includes(slot);
  return {
    ...selection,
    parts,
    chosen: isSuggested && !selection.chosen.includes(slot) ? [...selection.chosen, slot] : selection.chosen,
  };
}

export const toggleLock = (selection: Selection, slot: Slot): Selection => ({
  ...selection,
  locked: selection.locked.includes(slot) ? selection.locked.filter((s) => s !== slot) : [...selection.locked, slot],
});

/**
 * Swaps an outfit made for the other gender for its counterpart: same category, same variant.
 * This also applies to a locked outfit, because it can't be used any more.
 */
export function fitOutfit(selection: Selection, catalog: Catalog, gender: Gender): { selection: Selection; replaced: boolean } {
  const outfit = catalog.get('outfit', selection.parts.outfit);
  const group = outfit && catalog.group(outfit);
  if (!outfit || !group || group.gender === gender) return { selection, replaced: false };
  const counterpart = catalog.options('outfit', gender).find((o) => o.sort === outfit.sort && catalog.group(o)?.sort === group.sort);
  const parts = { ...selection.parts };
  if (counterpart) parts.outfit = counterpart.slug;
  else delete parts.outfit;
  return { selection: { ...selection, parts }, replaced: true };
}

/** Picks new parts for every unlocked slot. `random` returns a number from 0 up to, not including, 1. */
export function shuffle(selection: Selection, catalog: Catalog, gender: Gender, random: () => number = Math.random): Selection {
  const parts = { ...selection.parts };
  const isFree = (slot: Slot) => !selection.locked.includes(slot);
  const pick = (slot: Slot) => {
    let options: Block[] = catalog.options(slot, gender);
    // Reference sheets drop the background and need fixed poses, so chance never picks one.
    if (slot === 'shot') options = options.filter((o) => o.kind === 'shot' && !o.payload.plainBackground);
    const others = options.filter((o) => o.slug !== parts[slot]);
    const pool = others.length ? others : options;
    const chosen = pool[Math.floor(random() * pool.length)];
    if (chosen) parts[slot] = chosen.slug;
  };
  if (isFree('shot')) pick('shot');
  if (isFree('pose')) {
    // The camera angle only works with a fitting pose, for example lying down for a view from above.
    const suggested = isFree('shot') && catalog.suggestion(catalog.get('shot', parts.shot)?.payload.pose ?? null);
    if (suggested) parts.pose = suggested;
    else pick('pose');
  }
  for (const slot of ['gesture', 'expression', 'outfit', 'background'] as const) if (isFree(slot)) pick(slot);
  return { ...selection, parts, chosen: selection.chosen.filter((slot) => !isFree(slot)) };
}
