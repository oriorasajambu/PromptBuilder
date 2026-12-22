import type { SectionId } from '../../shared/assemble';
import type { Block } from '../../shared/content';
import type { Catalog, Slot } from '../../shared/selection';

export const SLOT_NAMES: Record<Slot, string> = {
  shot: 'Shot',
  pose: 'Pose',
  gesture: 'Gesture',
  expression: 'Expression',
  outfit: 'Outfit',
  background: 'Background',
};
export const SECTION_NAMES: Record<SectionId, string> = {
  ...SLOT_NAMES,
  quality: 'Quality',
  character: 'Character',
  extra: 'Extra tags',
  setting: 'Setting',
  lighting: 'Lighting',
  colorGrade: 'Color grade',
};

/** Backgrounds are known by their place, outfits by their own name. */
export function describe(block: Block, catalog: Catalog): { title: string; detail: string } {
  const group = catalog.group(block)?.title ?? '';
  if (block.kind === 'background') return { title: group, detail: block.title };
  if (block.kind === 'outfit') return { title: block.title, detail: group };
  return { title: block.title, detail: block.description };
}
export function shortName(block: Block, catalog: Catalog): string {
  const { title, detail } = describe(block, catalog);
  return block.kind === 'background' ? `${title}, ${detail}` : title;
}
