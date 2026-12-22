import type { Block, BlockKind, Gender } from './content';
import { danbooruTag, joinTags, splitTags, tagKey, userTags } from './tags';

export const QUALITY_TAGS =
  '(masterpiece:1.3), (best quality:1.2), (extremely detailed face:1.4), highres, ultra-detailed, cel shading';
export const SCENE_PREFIX = '(detailed background:1.2)';
export const DEFAULT_NEGATIVE_PROMPT = 'lowres, bad anatomy, bad hands, watermark';

export interface CharacterTraits {
  name: string;
  /** Danbooru tag of a known character. Empty for someone made up. */
  tag: string;
  gender: Gender;
  hair: string;
  eyes: string;
  extraTags: string;
}

export type BlockOf<K extends BlockKind> = Extract<Block, { kind: K }>;
export type Parts = { [K in BlockKind]?: BlockOf<K> | null };

export interface AssembleInput {
  character: CharacterTraits;
  parts: Parts;
  extraTags?: string;
}

export type SectionId =
  | 'quality'
  | 'character'
  | Exclude<BlockKind, 'background'>
  | 'extra'
  | 'setting'
  | 'lighting'
  | 'colorGrade';

export interface PromptSection {
  id: SectionId;
  tags: string[];
}

export interface AssembledPrompt {
  /** Before and after BREAK. `scene` is empty when the prompt has no background. */
  subject: PromptSection[];
  scene: PromptSection[];
  text: string;
  /** The shot shows several expressions of its own, so the chosen one is left out. */
  expressionIgnored: boolean;
  /** The shot is a sheet on a plain background, so the chosen one is left out. */
  backgroundIgnored: boolean;
}

/** Removes repeats across sections, keeping the first, then drops empty sections. */
function withoutRepeats(sections: [SectionId, string[]][]): PromptSection[] {
  const seen = new Set<string>();
  return sections
    .map(([id, tags]) => ({
      id,
      tags: tags.filter((tag) => {
        const key = tagKey(tag);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    }))
    .filter((section) => section.tags.length > 0);
}

export const sectionText = (sections: PromptSection[]) => sections.map((s) => joinTags(s.tags)).join(',\n');

export function assemblePrompt({ character, parts, extraTags = '' }: AssembleInput): AssembledPrompt {
  const { shot, pose, gesture, expression, outfit, background } = parts;
  const expressionIgnored = !!shot && shot.payload.expression === null && !!expression;
  const backgroundIgnored = !!shot?.payload.plainBackground && !!background;

  const hair = userTags(character.hair);
  const eyes = userTags(character.eyes);
  // Some fantasy outfits bring their own hair and eyes. They only apply if the character has none.
  const outfitTags = outfit
    ? [
        ...splitTags(outfit.payload.tags),
        ...(hair.length ? [] : splitTags(outfit.payload.hairTags)),
        ...(eyes.length ? [] : splitTags(outfit.payload.eyeTags)),
      ]
    : [];

  const subject = withoutRepeats([
    ['quality', splitTags(QUALITY_TAGS)],
    [
      'character',
      [
        character.gender === 'female' ? '1girl' : '1boy',
        // Models know a character by the tag. The name alone would only add noise.
        ...(character.tag.trim() ? userTags(danbooruTag(character.tag)) : userTags(character.name)),
        ...hair,
        ...eyes,
        ...userTags(character.extraTags),
      ],
    ],
    ['outfit', outfitTags],
    ['pose', splitTags(pose?.payload.tags ?? '')],
    ['gesture', splitTags(gesture?.payload.tags ?? '')],
    ['expression', expressionIgnored ? [] : splitTags(expression?.payload.tags ?? '')],
    ['shot', splitTags(shot?.payload.tags ?? '')],
    ['extra', userTags(extraTags)],
  ]);
  const scene =
    background && !backgroundIgnored
      ? withoutRepeats([
          ['setting', [SCENE_PREFIX, ...splitTags(background.payload.setting)]],
          ['lighting', splitTags(background.payload.lighting)],
          ['colorGrade', splitTags(background.payload.colorGrade)],
        ])
      : [];

  return {
    subject,
    scene,
    text: scene.length ? `${sectionText(subject)},\nBREAK\n${sectionText(scene)}` : sectionText(subject),
    expressionIgnored,
    backgroundIgnored,
  };
}
