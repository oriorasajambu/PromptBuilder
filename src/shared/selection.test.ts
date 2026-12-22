import { describe, expect, it } from 'vitest';
import { catalog, seed, slugOf } from '../../tests/support/seed';
import { Catalog, choosePart, EMPTY_SELECTION, fitOutfit, type Selection, shuffle, SLOTS, toggleLock } from './selection';

/** Small repeatable random source. */
const random = (start: number) => () => {
  start = (start * 1664525 + 1013904223) % 2 ** 32;
  return start / 2 ** 32;
};
const shot = (code: string, from: Selection = EMPTY_SELECTION) => choosePart(from, catalog, 'shot', slugOf(code));

describe('choosing a shot', () => {
  it('fills in the parts it suggests', () => {
    expect(shot('S-02').parts).toMatchObject({ pose: slugOf('A-01'), gesture: slugOf('B-03'), expression: slugOf('C-12') });
  });
  it('replaces earlier suggestions, but not chosen or locked parts', () => {
    let selection = choosePart(shot('S-02'), catalog, 'gesture', slugOf('B-06'));
    selection = toggleLock(selection, 'expression');
    expect(shot('S-12', selection).parts).toMatchObject({
      pose: slugOf('A-08'),
      gesture: slugOf('B-06'),
      expression: slugOf('C-12'),
    });
  });
  it('does not suggest archived parts', () => {
    const blocks = seed.blocks.map((b) => (b.code === 'A-01' ? { ...b, archived: true } : b));
    const picked = choosePart(EMPTY_SELECTION, new Catalog(blocks, seed.groups), 'shot', slugOf('S-02'));
    expect(picked.parts.pose).toBeUndefined();
    expect(picked.parts.gesture).toBe(slugOf('B-03'));
  });
});

describe('changing gender', () => {
  it('finds a counterpart for every outfit, and it leads back', () => {
    for (const outfit of catalog.options('outfit', 'female')) {
      const start: Selection = { ...EMPTY_SELECTION, parts: { outfit: outfit.slug }, locked: ['outfit'] };
      const male = fitOutfit(start, catalog, 'male');
      expect(male.replaced).toBe(true);
      expect(male.selection.parts.outfit).toMatch(/^outfit\/male\//);
      expect(fitOutfit(male.selection, catalog, 'female').selection.parts.outfit).toBe(outfit.slug);
    }
  });
  it('leaves a fitting outfit alone', () => {
    const start: Selection = { ...EMPTY_SELECTION, parts: { outfit: catalog.options('outfit', 'male')[0]!.slug } };
    expect(fitOutfit(start, catalog, 'male')).toEqual({ selection: start, replaced: false });
    expect(fitOutfit(EMPTY_SELECTION, catalog, 'male').replaced).toBe(false);
  });
});

describe('shuffle', () => {
  it('fills every slot, never picks a sheet, and pairs the pose with the shot', () => {
    let selection = EMPTY_SELECTION;
    const next = random(7);
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const before = selection.parts;
      selection = shuffle(selection, catalog, 'male', next);
      const parts = catalog.parts(selection);
      for (const slot of SLOTS) {
        expect(parts[slot], slot).toBeTruthy();
        if (slot !== 'pose') expect(selection.parts[slot]).not.toBe(before[slot]);
      }
      expect(parts.shot!.payload.plainBackground).toBe(false);
      expect(parts.pose!.code).toBe(parts.shot!.payload.pose);
      expect(catalog.group(parts.outfit!)?.gender).toBe('male');
      seen.add(selection.parts.shot!);
    }
    expect(seen.size).toBe(23);
  });
  it('keeps locked parts and still changes the pose under a locked shot', () => {
    let selection = shot('S-12');
    for (const slot of ['shot', 'outfit'] as const) selection = toggleLock(selection, slot);
    const shuffled = shuffle(selection, catalog, 'female', random(3));
    expect(shuffled.parts.shot).toBe(slugOf('S-12'));
    expect(shuffled.parts.outfit).toBeUndefined();
    expect(shuffled.parts.pose).not.toBe(slugOf('A-08'));
  });
  it('never picks archived parts, even when none are left', () => {
    const blocks = seed.blocks.map((b) => (b.kind === 'gesture' ? { ...b, archived: b.code !== 'B-01' } : b.kind === 'background' ? { ...b, archived: true } : b));
    const small = new Catalog(blocks, seed.groups);
    const result = shuffle({ ...EMPTY_SELECTION, parts: { gesture: slugOf('B-01') } }, small, 'female', () => 0.999999);
    expect(result.parts.gesture).toBe(slugOf('B-01'));
    expect(result.parts.background).toBeUndefined();
  });
});
