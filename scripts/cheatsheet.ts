import type { Block, ContentGroup, Gender } from '../src/shared/content';
import { slugify } from '../src/shared/slug';
import { isSubjectTag, joinTags, splitTags } from '../src/shared/tags';

/** What the cheat sheet holds today. A difference means its format changed and the parser needs a look. */
export const EXPECTED = { shot: 26, pose: 14, gesture: 18, expression: 18, background: 65, outfit: 184 } as const;
const EXPECTED_LOCATIONS = 35;
const EXPECTED_OUTFIT_GROUPS = 46;

export interface Parsed {
  groups: ContentGroup[];
  blocks: Block[];
  /** Background slug by original image file name. */
  imageBlocks: Map<string, string>;
}

const SCENE_TAGS = new Set([
  'abyssal blue and aquamarine tank light',
  'abyssal blue aquamarine light',
  'abyssal blue aquamarine tank light',
  'bioluminescent woodland light',
  'botanical greenhouse or enchanted forest clearing',
  'bright summer sun',
  'candelabra candlelight',
  'cold grey window light',
  'cool aquarium blue or coastal daylight',
  'dappled natural light',
  'dappled sunlight through tree canopy',
  'deep shadows',
  'deep space star field',
  'divine overhead light',
  'dramatic raking light',
  'dust in air',
  'fireplace glow',
  'glistening water',
  'hard fluorescent light and deep shadow',
  'harsh fluorescent or neon light',
  'misty steam',
  'paper lantern warm amber accent lights',
  'rain-slick wet ground reflections',
  'refracted water shimmer and abyssal blue tank glow',
  'shaft of window light or golden hour',
  'single shaft of golden sunlight and warm lantern glow',
  'soft diffused morning light',
  'soft diffused warm natural light',
  'soft diffused window light',
  'soft moonlight on water',
  'soft warm natural light',
  'sunny day',
  'torch or diffused natural light',
  'warm afternoon sunlight',
  'warm single candlelight',
  'warm torchlight',
  'warm torchlight and hearth glow',
]);

const HAIR_TAGS = new Set([
  'dark hair long and loose drifting in unseen wind',
  'dark undercut hair',
  'long hair floating gently upward',
  'long hair floating gently upward with bioluminescent point-lights in strands',
  'long silver-white or pale hair worn down and drifting in unseen wind',
  'silver-white hair with light particles',
]);
const EYE_TAGS = new Set([
  'deep abyssal blue eyes',
  'eyes glowing deep abyssal blue',
  'eyes glowing with deep violet and gold nebula light',
  'eyes glowing with starlight',
  'glowing abyssal blue eyes',
]);

export const isSceneTag = (tag: string) =>
  /\bbackground\b|\blighting\b|\bcolor grade\b|\batmosphere$|\bbokeh$/i.test(tag) || SCENE_TAGS.has(tag.toLowerCase());

/** Camera tags whose placeholder has a sensible fixed value. Other tags with a placeholder are dropped. */
const SHOT_REPLACEMENTS: [RegExp, string][] = [
  [/^incredibly sharp focus on \[.*\]$/, 'incredibly sharp focus on eyes'],
  [/^each showing a different expression\b/, 'each showing a different expression'],
];
/** Pose tags that list choices in brackets, which Stable Diffusion would read as emphasis. */
const POSE_REPLACEMENTS = new Map([
  ['seated on (chair/bench/edge of bed)', 'seated'],
  ['flat on ground (bed/grass/floor)', 'flat on back'],
  ['back against wall (or shoulder against wall)', 'back against wall'],
  ['leaning into (someone/chest)', 'leaning in close'],
  ['elbow on knee (or surface)', 'elbow on knee'],
]);
/** The approved design uses this name. */
const SHOT_TITLES: Record<number, string> = { 4: 'Candid Side Profile' };

interface Line {
  text: string;
  number: number;
}

const fail = (line: Line, message: string): never => {
  throw new Error(`Cheat sheet line ${line.number}: ${message}`);
};

/** Removes markdown, emoji and extra spaces. */
export const plain = (value: string) =>
  value
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200D|\uFE0F|\u20E3/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

interface Section {
  heading: Line;
  level: number;
  body: Line[];
}

/** Cuts lines into sections at headings of the given levels, ignoring `#` inside code blocks. */
function sections(lines: Line[], levels: number[]): Section[] {
  const result: Section[] = [];
  let inCode = false;
  for (const line of lines) {
    if (line.text.startsWith('```')) inCode = !inCode;
    const level = inCode ? 0 : (/^(#{1,6}) /.exec(line.text)?.[1]?.length ?? 0);
    if (levels.includes(level)) result.push({ heading: line, level, body: [] });
    else result.at(-1)?.body.push(line);
  }
  return result;
}

const title = (section: Section) => plain(section.heading.text.replace(/^#+ /, ''));

function codeBlocks(lines: Line[]): string[] {
  const blocks: string[] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    if (line.text.startsWith('```')) {
      if (current) blocks.push(current.join(' '));
      current = current ? null : [];
    } else current?.push(line.text);
  }
  if (current && lines[0]) fail(lines[0], 'code block is never closed');
  return blocks;
}

const cleanTags = (prompt: string) => splitTags(prompt.trim().replace(/\.$/, ''));

function parsePoses(section: Section): Block[] {
  const kinds = { A: 'pose', B: 'gesture', C: 'expression' } as const;
  return sections(section.body, [2, 3]).flatMap((entry) => {
    const match = /^([ABC])-(\d{2}): (.+)$/.exec(title(entry));
    if (!match) return [];
    const [, letter, number, name] = match as unknown as [string, 'A' | 'B' | 'C', string, string];
    const blocks = codeBlocks(entry.body);
    if (blocks.length !== 1) fail(entry.heading, `expected 1 tag block, found ${blocks.length}`);
    const description = entry.body.find((l) => l.text.startsWith('**Description:**'));
    return [
      {
        kind: kinds[letter],
        code: `${letter}-${number}`,
        slug: `${kinds[letter]}/${letter.toLowerCase()}-${number}`,
        group: null,
        title: name,
        description: plain(description?.text.replace('**Description:**', '') ?? ''),
        sort: Number(number),
        payload: { tags: joinTags(cleanTags(blocks[0] ?? '').map((tag) => POSE_REPLACEMENTS.get(tag) ?? tag)) },
      } as Block,
    ];
  });
}

function parseShots(section: Section): Block[] {
  const all = sections(section.body, [2]);
  const table = new Map<number, string[]>();
  for (const line of all.find((s) => title(s).startsWith('Quick Reference'))?.body ?? []) {
    const cells = line.text.split('|').map((c) => c.trim());
    if (/^\d+$/.test(cells[1] ?? '')) table.set(Number(cells[1]), cells);
  }
  return all.flatMap((entry) => {
    const number = Number(/^(\d+)\. /.exec(title(entry))?.[1]);
    if (!number) return [];
    const row = table.get(number) ?? fail(entry.heading, 'shot is missing from the quick reference table');
    const find = (label: string) =>
      entry.body.find((l) => l.text.startsWith(`**${label}:**`))?.text ?? fail(entry.heading, `no "${label}"`);

    const size = /(\d+) ?x ?(\d+)/.exec(find('Recommended Resolution')) ?? fail(entry.heading, 'no resolution');
    if (plain(row[7] ?? '') !== `${size[1]}×${size[2]}`) fail(entry.heading, 'resolution differs from the table');

    const templates = find('Suggested Templates');
    // The hint in brackets can name other codes, so read the codes before it.
    const codes = (source: string) => {
      const first = (letter: string) => new RegExp(`${letter}-\\d{2}`).exec(source)?.[0];
      return { pose: first('A'), gesture: first('B'), expression: /C-01 → C-18/.test(source) ? null : first('C') };
    };
    const suggested = codes(templates);
    const listed = codes(row.slice(3, 6).join(' '));
    if (JSON.stringify(suggested) !== JSON.stringify(listed)) fail(entry.heading, 'template codes differ from the table');

    const tags = cleanTags(codeBlocks(entry.body)[0] ?? '')
      .map((tag) => SHOT_REPLACEMENTS.find(([pattern]) => pattern.test(tag))?.[1] ?? tag)
      .filter((tag) => !/[[\]]/.test(tag) && !isSubjectTag(tag))
      .map((tag) => tag.replace(/:$/, ''));
    const note = [...templates.matchAll(/(?:([ABC]-\d{2})[^`]*` )?\*\(([^*]+)\)\*/g)]
      // "required" is about the code right before it.
      .map(([, code, hint = '']) => (hint.startsWith('required') ? `${code} ${plain(hint)}` : plain(hint)))
      .filter((hint) => !hint.startsWith('swap freely'))
      .join('; ');
    const name = SHOT_TITLES[number] ?? plain(row[2] ?? '');
    return [
      {
        kind: 'shot',
        code: `S-${String(number).padStart(2, '0')}`,
        slug: `shot/${String(number).padStart(2, '0')}-${slugify(name)}`,
        group: null,
        title: name,
        description: plain(row[8] ?? ''),
        sort: number,
        payload: {
          tags: joinTags(tags),
          width: Number(size[1]),
          height: Number(size[2]),
          ...suggested,
          plainBackground: tags.some((tag) => /^neutral( \w+)? background$/.test(tag)),
          note: note || null,
        },
      } as Block,
    ];
  });
}

function parseBackgrounds(section: Section, parsed: Parsed) {
  for (const location of sections(section.body, [2])) {
    const match = /^(\d+)\. (.+)$/.exec(title(location));
    if (!match) continue;
    const [, number = '', name = ''] = match;
    const group = `location/${slugify(name)}`;
    parsed.groups.push({ kind: 'location', gender: null, slug: group, title: name, sort: Number(number) });
    sections(location.body, [3]).forEach((variant, index) => {
      const label = title(variant).replace(/^Variant \d+ — /, '');
      const blocks = codeBlocks(variant.body).map(cleanTags);
      if (blocks.length !== 3) fail(variant.heading, `expected 3 tag blocks, found ${blocks.length}`);
      const [setting = [], lighting = [], colorGrade = []] = blocks;
      const block = `background/${slugify(name)}/${slugify(label)}`;
      parsed.blocks.push({
        kind: 'background',
        code: null,
        slug: block,
        group,
        title: label,
        description: '',
        sort: index + 1,
        payload: {
          setting: joinTags(setting.filter((tag) => !/^\(detailed background:[\d.]+\)$/.test(tag))),
          lighting: joinTags(lighting),
          colorGrade: joinTags(colorGrade),
        },
      });
      // Matched by position: several image captions name another variant.
      for (const line of variant.body) {
        const file = /!\[[^\]]*\]\(\/?Background\/([^)]+)\)/.exec(line.text)?.[1];
        if (!file) continue;
        if (parsed.imageBlocks.has(file)) fail(line, `${file} is used twice`);
        parsed.imageBlocks.set(file, block);
      }
    });
  }
}

function parseOutfits(section: Section, gender: Gender, parsed: Parsed) {
  for (const category of sections(section.body, [2])) {
    const match = /^(\d+)\. (.+)$/.exec(title(category));
    if (!match) continue;
    const [, number = '', name = ''] = match;
    const key = `${gender}/${slugify(name)}`;
    parsed.groups.push({ kind: 'outfit', gender, slug: `outfit/${key}`, title: name, sort: Number(number) });
    for (const variant of sections(category.body, [3])) {
      const parts = /^Variant ([A-D]): (.+?)(?: — (.+))?$/.exec(title(variant)) ?? fail(variant.heading, 'not a variant');
      const [, letter = '', label = '', mood = ''] = parts;
      // Levels 4 and 5 are both used for the same headings.
      const details = sections(variant.body, [4, 5]);
      const full = details.find((d) => title(d) === 'Full SD Prompt') ?? fail(variant.heading, 'no full prompt');
      const prompts = codeBlocks(full.body);
      if (prompts.length !== 1) fail(full.heading, `expected 1 prompt, found ${prompts.length}`);
      const tags = cleanTags(prompts[0] ?? '').filter((tag) => !isSubjectTag(tag));
      parsed.blocks.push({
        kind: 'outfit',
        code: null,
        slug: `outfit/${key}/${letter.toLowerCase()}-${slugify(label)}`,
        group: `outfit/${key}`,
        title: label,
        description: mood,
        sort: letter.charCodeAt(0) - 64,
        payload: {
          tags: joinTags(tags.filter((tag) => !isSceneTag(tag) && !HAIR_TAGS.has(tag) && !EYE_TAGS.has(tag))),
          sceneTags: joinTags(tags.filter(isSceneTag)),
          hairTags: joinTags(tags.filter((tag) => HAIR_TAGS.has(tag))),
          eyeTags: joinTags(tags.filter((tag) => EYE_TAGS.has(tag))),
          details: details
            .filter((d) => d !== full)
            .map((d) => ({ label: title(d), text: plain(d.body.map((l) => l.text).filter((l) => !/^-{3,}$/.test(l)).join(' ')) })),
        },
      });
    }
  }
}

export function parseCheatsheet(markdown: string): Parsed {
  const lines = markdown.split(/\r?\n/).map((text, index) => ({ text, number: index + 1 }));
  const chapters = sections(lines, [1]);
  const chapter = (name: string) => {
    const found = chapters.filter((c) => title(c).includes(name));
    if (found.length !== 1 || !found[0]) throw new Error(`Expected one "${name}" chapter, found ${found.length}`);
    return found[0];
  };
  const parsed: Parsed = { groups: [], blocks: [], imageBlocks: new Map() };
  parsed.blocks.push(...parseShots(chapter('Shot Guide')), ...parsePoses(chapter('Pose & Expression')));
  parseBackgrounds(chapter('Background, Setting'), parsed);
  parseOutfits(chapter('— Female'), 'female', parsed);
  parseOutfits(chapter('— Male'), 'male', parsed);

  const problems: string[] = [];
  const count = (label: string, actual: number, expected: number) => {
    if (actual !== expected) problems.push(`${label}: expected ${expected}, found ${actual}`);
  };
  for (const [kind, expected] of Object.entries(EXPECTED))
    count(kind, parsed.blocks.filter((b) => b.kind === kind).length, expected);
  count('locations', parsed.groups.filter((g) => g.kind === 'location').length, EXPECTED_LOCATIONS);
  count('outfit categories', parsed.groups.filter((g) => g.kind === 'outfit').length, EXPECTED_OUTFIT_GROUPS);
  const slugs = [...parsed.blocks, ...parsed.groups].map((item) => item.slug);
  for (const s of new Set(slugs.filter((item, i) => slugs.indexOf(item) !== i))) problems.push(`slug used twice: ${s}`);
  if (problems.length) throw new Error(`The cheat sheet does not match what the importer knows:\n- ${problems.join('\n- ')}`);
  return parsed;
}
