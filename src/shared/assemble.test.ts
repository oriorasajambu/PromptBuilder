import { describe, expect, it } from 'vitest';
import { catalog, slugOf } from '../../tests/support/seed';
import { assemblePrompt, type AssembledPrompt, type CharacterTraits, type Parts, SCENE_PREFIX } from './assemble';
import type { Gender } from './content';
import { isSubjectTag, splitTags, tagKey } from './tags';

const mira: CharacterTraits = { name: 'Mira Voss', tag: '', gender: 'female', hair: 'short silver hair', eyes: 'grey eyes', extraTags: 'adult' };
const as = (gender: Gender): CharacterTraits => ({ ...mira, gender });

function problems(prompt: AssembledPrompt, gender: Gender): string[] {
  const found: string[] = [];
  const sides = prompt.text.split('BREAK');
  if (sides.length !== (prompt.scene.length ? 2 : 1)) found.push('BREAK count');
  if (/[[\]`→*]|,\s*,|^\s*,|,\s*$|undefined|null/.test(prompt.text)) found.push('stray characters');
  const all = sides.map(splitTags);
  const subjects = all.flat().filter(isSubjectTag);
  if (subjects.join() !== (gender === 'female' ? '1girl' : '1boy')) found.push(`subjects ${subjects.join()}`);
  for (const tags of all) {
    const keys = tags.map(tagKey);
    if (new Set(keys).size !== keys.length) found.push(`repeat ${keys.find((k, i) => keys.indexOf(k) !== i)}`);
    for (const tag of tags) if (tag.split('(').length !== tag.split(')').length) found.push(`brackets ${tag}`);
  }
  return found;
}

describe('assemblePrompt with all real content', () => {
  const poses = catalog.options('pose', 'female');
  const gestures = catalog.options('gesture', 'female');
  const expressions = catalog.options('expression', 'female');
  const backgrounds = catalog.options('background', 'female');

  it.each(['female', 'male'] as const)('is well formed for every %s outfit in every shot, with every other part', (gender) => {
    const used = new Set<string>();
    const failures: string[] = [];
    let i = 0;
    for (const outfit of catalog.options('outfit', gender))
      for (const shot of catalog.options('shot', gender)) {
        const at = <T,>(list: T[]) => list[i % list.length]!;
        const parts: Parts = { shot, outfit, pose: at(poses), gesture: at(gestures), expression: at(expressions), background: at(backgrounds) };
        i += 1;
        for (const part of Object.values(parts)) if (part) used.add(part.slug);
        for (const problem of problems(assemblePrompt({ character: as(gender), parts }), gender))
          failures.push(`${outfit.slug} + ${shot.slug} + ${parts.background!.slug}: ${problem}`);
      }
    expect(failures).toEqual([]);
    expect(used.size).toBe(92 + 26 + 50 + 65);
  });
});

describe('assemblePrompt', () => {
  const parts = {
    shot: catalog.get('shot', slugOf('S-02')),
    pose: catalog.get('pose', slugOf('A-01')),
    background: catalog.get('background', 'background/school-rooftop/sunset-romantic-dramatic'),
  };

  it('follows the order of the cheat sheet', () => {
    const { text, subject, scene } = assemblePrompt({ character: mira, parts, extraTags: 'wind' });
    expect(subject.map((s) => s.id)).toEqual(['quality', 'character', 'pose', 'shot', 'extra']);
    expect(scene.map((s) => s.id)).toEqual(['setting', 'lighting', 'colorGrade']);
    expect(text).toContain('1girl, Mira Voss, short silver hair, grey eyes, adult,\nstanding, standing upright');
    expect(text).toContain(`wind,\nBREAK\n${SCENE_PREFIX}, anime school rooftop at sunset`);
  });

  it('works with nothing chosen', () => {
    const blank = { name: '', tag: '', gender: 'male', hair: '', eyes: '', extraTags: '' } as const;
    const { text } = assemblePrompt({ character: blank, parts: {} });
    expect(text.endsWith('cel shading,\n1boy')).toBe(true);
  });

  it('leaves out what a reference sheet cannot use, and says so', () => {
    const sheet = { ...parts, shot: catalog.get('shot', slugOf('S-25')), expression: catalog.get('expression', slugOf('C-02')) };
    const result = assemblePrompt({ character: mira, parts: sheet });
    expect(result).toMatchObject({ expressionIgnored: true, backgroundIgnored: true, scene: [] });
    expect(result.text).not.toMatch(/BREAK|warm smile/);
    expect(assemblePrompt({ character: mira, parts })).toMatchObject({ expressionIgnored: false, backgroundIgnored: false });
  });

  it('keeps the structure whatever a person types', () => {
    const character = { ...mira, name: 'Mira, 1boy', extraTags: 'adult), (open' };
    const prompt = assemblePrompt({ character, parts, extraTags: 'BREAK\n(soft light:1.1), STANDING, [x, 1girl' });
    expect(problems(prompt, 'female')).toEqual([]);
    expect(prompt.subject.at(-1)?.tags).toEqual(['(soft light:1.1)', 'x']);
  });

  it('uses the Danbooru tag in place of the name, however it was typed', () => {
    for (const tag of ['tsunade \\(naruto\\)', 'tsunade (naruto)', 'tsunade_(naruto)']) {
      const { text } = assemblePrompt({ character: { ...mira, name: 'Tsunade', tag, hair: '' }, parts: {} });
      expect(text, tag).toContain('1girl, tsunade \\(naruto\\), grey eyes');
      expect(text).not.toContain('Tsunade');
    }
    const weighted = assemblePrompt({ character: { ...mira, tag: '(tsunade \\(naruto\\):1.2), naruto' }, parts: {} });
    expect(weighted.text).toContain('1girl, (tsunade \\(naruto\\):1.2), naruto, short silver hair');
  });

  it("uses an outfit's hair and eyes only when the character has none", () => {
    const outfit = catalog.options('outfit', 'female').find((o) => o.payload.hairTags && o.payload.eyeTags)!;
    const [hair, eyes] = [outfit.payload.hairTags, outfit.payload.eyeTags];
    const own = assemblePrompt({ character: mira, parts: { outfit } }).text;
    expect(own).not.toContain(hair);
    expect(own).not.toContain(eyes);
    const open = assemblePrompt({ character: { ...mira, hair: '' }, parts: { outfit } }).text;
    expect(open).toContain(hair);
    expect(open).not.toContain(eyes);
  });
});
