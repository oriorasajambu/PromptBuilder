import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Block, type BlockKind, seedSchema } from '../src/shared/content';
import { slugify } from '../src/shared/slug';
import { isSubjectTag, splitTags } from '../src/shared/tags';
import { EXPECTED, isSceneTag, parseCheatsheet, plain } from './cheatsheet';

const seed = seedSchema.parse(JSON.parse(readFileSync('content/seed.json', 'utf8')));
const blocks = <K extends BlockKind>(kind: K) => seed.blocks.filter((b): b is Extract<Block, { kind: K }> => b.kind === kind);

describe('content/seed.json', () => {
  it('holds every part of the cheat sheet', () => {
    const counts = Object.fromEntries(Object.keys(EXPECTED).map((kind) => [kind, blocks(kind as BlockKind).length]));
    expect(counts).toEqual(EXPECTED);
  });

  it('has unique slugs and no broken references', () => {
    const slugs = [...seed.blocks, ...seed.groups].map((item) => item.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    const groups = new Set(seed.groups.map((g) => g.slug));
    expect(seed.blocks.filter((b) => b.group && !groups.has(b.group))).toEqual([]);
    const codes = new Set(seed.blocks.map((b) => b.code));
    for (const { payload } of blocks('shot'))
      for (const code of [payload.pose, payload.gesture, payload.expression]) if (code) expect(codes).toContain(code);
  });

  it('has no leftover placeholders, subject tags or unbalanced brackets in any prompt text', () => {
    const texts = seed.blocks.flatMap((b) =>
      b.kind === 'background' ? Object.values(b.payload) : [b.payload.tags],
    );
    for (const text of texts) {
      expect(text).not.toMatch(/[[\]`→]|setting specifics|\bBREAK\b|detailed background/);
      expect(splitTags(text).filter(isSubjectTag)).toEqual([]);
      expect(text.split('(').length, text).toBe(text.split(')').length);
    }
  });

  it('keeps scenery out of the outfits', () => {
    for (const { payload } of blocks('outfit')) {
      expect(splitTags(payload.tags).filter(isSceneTag)).toEqual([]);
      expect(splitTags(payload.tags).length).toBeGreaterThan(3);
    }
  });

  it('marks the three reference sheets', () => {
    expect(blocks('shot').filter((b) => b.payload.plainBackground).map((b) => b.code)).toEqual(['S-06', 'S-22', 'S-25']);
    expect(blocks('shot').filter((b) => !b.payload.expression).map((b) => b.code)).toEqual(['S-25']);
  });

  it('lists exactly the images on disk, one per background except the arcade', () => {
    const files = readdirSync('public/images/backgrounds').map((f) => f.replace('.webp', ''));
    expect(seed.images.map((i) => i.id).sort()).toEqual(files.sort());
    const used = seed.images.flatMap((i) => i.block ?? []);
    expect(new Set(used).size).toBe(used.length);
    expect(seed.images.length - used.length).toBe(62);
    expect(blocks('background').map((b) => b.slug).filter((s) => !used.includes(s))).toEqual([
      'background/arcade/night-neon-retro',
    ]);
  });
});

describe('cheat sheet parser', () => {
  it('stops when the format is not the one it knows', () => {
    expect(() => parseCheatsheet('# Something else')).toThrow(/Expected one "Shot Guide" chapter/);
  });
  it('cleans titles', () => {
    expect(plain('👁️‍🗨️ 20. [The **Lean-In**](#x)')).toBe('20. The Lean-In');
    expect(slugify('Café / Coffee Shop')).toBe('cafe-coffee-shop');
    expect(slugify("God's-Eye Aerial")).toBe('gods-eye-aerial');
  });
  it('tells scenery from garments that glow', () => {
    expect(['bar interior background with neon', 'soft moonlight on water'].every(isSceneTag)).toBe(true);
    expect(['faint magical glow on fabric edges', 'silver star hair pins'].some(isSceneTag)).toBe(false);
  });
});
