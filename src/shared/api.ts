import { z } from 'zod';
import {
  type Block,
  backgroundPayload,
  type ContentGroup,
  genderSchema,
  outfitPayload,
  posePayload,
  shotPayload,
} from './content';
import { PASSWORD_MIN } from './constants';
import type { CatalogBlock } from './selection';

/** Error codes the server sends as `{ error, message? }`. */
export type ApiErrorCode =
  | 'invalid_input'
  | 'signed_out'
  | 'forbidden'
  | 'not_found'
  | 'wrong_credentials'
  | 'wrong_password'
  | 'too_many_attempts'
  | 'link_expired'
  | 'email_taken'
  | 'last_admin'
  | 'not_deactivated'
  | 'changed_elsewhere'
  | 'unknown_part'
  | 'archived_part'
  | 'wrong_gender'
  | 'limit_reached'
  | 'invalid_image'
  | 'too_large'
  | 'busy'
  | 'internal';

const line = (max: number) => z.string().trim().max(max);
const required = (max: number) => line(max).min(1);
const slug = z.string().min(1).max(191);

// --- Account ---

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
/** Not trimmed: spaces can be part of a password. The upper limit keeps hashing cheap. */
export const passwordSchema = z.string().min(PASSWORD_MIN).max(200);
export const roleSchema = z.enum(['user', 'admin']);
export type Role = z.infer<typeof roleSchema>;

export interface Me {
  id: number;
  email: string;
  name: string;
  role: Role;
}
export interface AuthOptions {
  /** Without email, a forgotten password is reset with a link from an admin. */
  emailEnabled: boolean;
}
export interface LinkInfo {
  purpose: 'invite' | 'reset';
  email: string;
  expiresAt: string;
}
export const signInInput = z.object({ email: line(254).toLowerCase(), password: z.string().max(200) });
export const forgotInput = z.object({ email: emailSchema });
export const linkInput = z.object({ token: z.string().min(1).max(100) });
export const setPasswordInput = linkInput.extend({ password: passwordSchema });
export const changePasswordInput = z.object({ current: z.string().max(200), password: passwordSchema });
export const updateMeInput = z.object({ name: required(100) });

// --- Characters ---

export const traitsSchema = z.object({
  name: line(100),
  /** Missing in prompts saved before characters had a tag. */
  tag: line(200).default(''),
  gender: genderSchema,
  hair: line(300),
  eyes: line(300),
  extraTags: line(2000),
});
export const characterInput = traitsSchema.extend({ name: required(100) });
export type CharacterInput = z.infer<typeof characterInput>;
export interface Character extends CharacterInput {
  id: number;
  updatedAt: string;
}

// --- Saved prompts ---

const partSlugs = z.strictObject({
  shot: slug.nullish(),
  pose: slug.nullish(),
  gesture: slug.nullish(),
  expression: slug.nullish(),
  outfit: slug.nullish(),
  background: slug.nullish(),
});
export const promptInput = z
  .object({
    title: required(150),
    parts: partSlugs,
    character: traitsSchema,
    extraTags: line(2000),
    negativePrompt: line(4000),
    mode: z.enum(['auto', 'custom']),
    customText: z.string().max(20_000).nullable(),
  })
  .refine((p) => (p.mode === 'custom') === (p.customText !== null), {
    path: ['customText'],
    message: 'Only a custom prompt has its own text',
  });
export type PromptInput = z.infer<typeof promptInput>;
export interface SavedPrompt extends Omit<PromptInput, 'parts'> {
  id: number;
  parts: Partial<Record<Block['kind'], string>>;
  /** The full text when it was last saved. The current text can differ, as parts change. */
  positivePrompt: string | null;
  updatedAt: string;
}

// --- Content ---

export interface ContentImage {
  id: number;
  source: 'static' | 'upload';
  path: string;
  width: number;
  height: number;
  block: string | null;
  isPrimary: boolean;
}
export interface Content {
  groups: ContentGroup[];
  /** Includes archived parts, because saved prompts can still use them. */
  blocks: CatalogBlock[];
  /** Images that belong to a background. */
  images: ContentImage[];
}

// --- Admin ---

export type UserStatus = 'invited' | 'active' | 'deactivated';
export interface AdminUser extends Me {
  status: UserStatus;
  lastSignInAt: string | null;
}
export interface AccountLink {
  url: string;
  purpose: 'invite' | 'reset';
  expiresAt: string;
  emailed: boolean;
}
export const createUserInput = z.object({ email: emailSchema, name: required(100), role: roleSchema });
export type CreateUserInput = z.infer<typeof createUserInput>;
export const updateUserInput = z.object({ name: required(100), role: roleSchema });
/** Repeating the address guards against deleting the wrong account. */
export const deleteUserInput = z.object({ email: line(254).toLowerCase() });

export type AdminBlock = CatalogBlock & { updatedAt: string; usedBy: number };
export interface AdminContent {
  groups: ContentGroup[];
  blocks: AdminBlock[];
}
const details = { title: required(150), description: line(1000) };
export const createBlockInput = z.union([
  z.object({ ...details, kind: z.literal('shot'), payload: shotPayload }),
  z.object({ ...details, kind: z.enum(['pose', 'gesture', 'expression']), payload: posePayload }),
  /** `group` is an existing location. `newGroup` is the title of a new one. */
  z.object({ ...details, kind: z.literal('background'), group: slug, payload: backgroundPayload }),
  z.object({ ...details, kind: z.literal('background'), newGroup: required(150), payload: backgroundPayload }),
  z.object({ ...details, kind: z.literal('outfit'), group: slug, payload: outfitPayload }),
]);
export type CreateBlockInput = z.infer<typeof createBlockInput>;
export const updateBlockInput = z.object({
  slug,
  ...details,
  payload: z.unknown(),
  /** The version that was edited. The change is refused if someone saved a newer one. */
  updatedAt: z.iso.datetime(),
});
export type UpdateBlockInput = z.infer<typeof updateBlockInput>;
export const archiveBlockInput = z.object({ slug, archived: z.boolean() });

export const assignImageInput = z.object({ block: slug.nullable(), isPrimary: z.boolean().optional() });
export type AssignImageInput = z.infer<typeof assignImageInput>;

/** Everything the website asks of its data source. The server and the demo both provide it. */
export interface ApiClient {
  authOptions(): Promise<AuthOptions>;
  me(): Promise<Me | null>;
  signIn(input: z.input<typeof signInInput>): Promise<Me>;
  signOut(): Promise<void>;
  forgotPassword(input: z.input<typeof forgotInput>): Promise<void>;
  inspectLink(input: z.input<typeof linkInput>): Promise<LinkInfo>;
  setPassword(input: z.input<typeof setPasswordInput>): Promise<Me>;
  changePassword(input: z.input<typeof changePasswordInput>): Promise<void>;
  updateMe(input: z.input<typeof updateMeInput>): Promise<Me>;

  content(): Promise<Content>;

  characters(): Promise<Character[]>;
  saveCharacter(input: CharacterInput, id?: number): Promise<Character>;
  deleteCharacter(id: number): Promise<void>;

  prompts(): Promise<SavedPrompt[]>;
  prompt(id: number): Promise<SavedPrompt>;
  savePrompt(input: PromptInput, id?: number): Promise<SavedPrompt>;
  deletePrompt(id: number): Promise<void>;

  admin: {
    users(): Promise<AdminUser[]>;
    createUser(input: CreateUserInput): Promise<{ user: AdminUser; link: AccountLink }>;
    createLink(id: number): Promise<AccountLink>;
    updateUser(id: number, input: z.input<typeof updateUserInput>): Promise<AdminUser>;
    deactivateUser(id: number): Promise<AdminUser>;
    restoreUser(id: number): Promise<AdminUser>;
    deleteUser(id: number, input: z.input<typeof deleteUserInput>): Promise<void>;

    content(): Promise<AdminContent>;
    createBlock(input: CreateBlockInput): Promise<AdminBlock>;
    updateBlock(input: UpdateBlockInput): Promise<AdminBlock>;
    archiveBlock(input: z.input<typeof archiveBlockInput>): Promise<AdminBlock>;

    images(): Promise<ContentImage[]>;
    assignImage(id: number, input: AssignImageInput): Promise<ContentImage>;
    uploadImage(file: Blob): Promise<ContentImage>;
    deleteImage(id: number): Promise<void>;
  };
}
