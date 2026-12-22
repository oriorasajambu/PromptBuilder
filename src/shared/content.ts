import { z } from 'zod';

const text = z.string().trim().min(1);
const slug = z.string().regex(/^[a-z0-9]+(?:[-/][a-z0-9]+)*$/);

export const genderSchema = z.enum(['female', 'male']);
export type Gender = z.infer<typeof genderSchema>;

export const posePayload = z.object({ tags: text });

export const shotPayload = z.object({
  tags: text,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Suggested parts. A null expression means the shot shows several of its own. */
  pose: z.string().regex(/^A-\d{2}$/),
  gesture: z.string().regex(/^B-\d{2}$/),
  expression: z.string().regex(/^C-\d{2}$/).nullable(),
  /** The shot sets its own plain background, such as a reference sheet. */
  plainBackground: z.boolean(),
  note: text.nullable(),
});

export const backgroundPayload = z.object({ setting: text, lighting: text, colorGrade: text });

export const outfitPayload = z.object({
  tags: text,
  /** Background and lighting tags from the source. Kept out of prompts: the chosen background sets these. */
  sceneTags: z.string(),
  /** Hair and eyes some fantasy outfits bring along. Used only when the character has none. */
  hairTags: z.string(),
  eyeTags: z.string(),
  /** Descriptions from the cheat sheet, piece by piece. */
  details: z.array(z.object({ label: text, text })),
});

const base = { slug, title: text, description: z.string(), sort: z.number().int().nonnegative() };
export const blockSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('shot'), code: z.string().regex(/^S-\d{2}$/), group: z.null(), payload: shotPayload }),
  z.object({ ...base, kind: z.literal('pose'), code: z.string().regex(/^A-\d{2}$/), group: z.null(), payload: posePayload }),
  z.object({ ...base, kind: z.literal('gesture'), code: z.string().regex(/^B-\d{2}$/), group: z.null(), payload: posePayload }),
  z.object({ ...base, kind: z.literal('expression'), code: z.string().regex(/^C-\d{2}$/), group: z.null(), payload: posePayload }),
  z.object({ ...base, kind: z.literal('background'), code: z.null(), group: slug, payload: backgroundPayload }),
  z.object({ ...base, kind: z.literal('outfit'), code: z.null(), group: slug, payload: outfitPayload }),
]);
export type Block = z.infer<typeof blockSchema>;
export type BlockKind = Block['kind'];

export const groupSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('location'), gender: z.null(), slug, title: text, sort: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('outfit'), gender: genderSchema, slug, title: text, sort: z.number().int().nonnegative() }),
]);
export type ContentGroup = z.infer<typeof groupSchema>;

export const seedImageSchema = z.object({
  /** File below public/images/backgrounds, without the extension. */
  id: z.string().regex(/^\d{4}-\d{2}-\d{2}-\d{6}$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  block: slug.nullable(),
});
export type SeedImage = z.infer<typeof seedImageSchema>;

export const seedSchema = z.object({
  groups: z.array(groupSchema),
  blocks: z.array(blockSchema),
  images: z.array(seedImageSchema),
});
export type Seed = z.infer<typeof seedSchema>;
