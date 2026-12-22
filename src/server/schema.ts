import {
  type AnyMySqlColumn,
  boolean,
  char,
  customType,
  index,
  int,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  smallint,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';
import type { CharacterTraits } from '../shared/assemble';
import type { Block } from '../shared/content';

/** MariaDB keeps JSON as text and returns text, so it is parsed here. */
const json = <T>() =>
  customType<{ data: T; driverData: string }>({
    dataType: () => 'json',
    toDriver: (value) => JSON.stringify(value),
    fromDriver: (value) => (typeof value === 'string' ? (JSON.parse(value) as T) : (value as T)),
  });

/** UTC with milliseconds. The connection uses UTC as well. */
const time = customType<{ data: Date; driverData: Date | string }>({
  dataType: () => 'datetime(3)',
  fromDriver: (value) => (value instanceof Date ? value : new Date(`${value.replace(' ', 'T')}Z`)),
});

const now = () => new Date();
const id = () => int('id', { unsigned: true }).autoincrement().primaryKey();
const timestamps = {
  createdAt: time('created_at').notNull().$defaultFn(now),
  updatedAt: time('updated_at').notNull().$defaultFn(now).$onUpdateFn(now),
};
const softDelete = { ...timestamps, deletedAt: time('deleted_at') };
const slug = () => varchar('slug', { length: 191 }).notNull();
const gender = (name: string) => mysqlEnum(name, ['female', 'male']);

export const users = mysqlTable('users', {
  id: id(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  name: varchar('name', { length: 100 }).notNull(),
  /** Empty until the invite is accepted. */
  passwordHash: varchar('password_hash', { length: 255 }),
  role: mysqlEnum('role', ['user', 'admin']).notNull().default('user'),
  lastSignInAt: time('last_sign_in_at'),
  ...softDelete,
});

const userId = () =>
  int('user_id', { unsigned: true })
    .notNull()
    .references((): AnyMySqlColumn => users.id, { onDelete: 'cascade' });

export const sessions = mysqlTable(
  'sessions',
  {
    tokenHash: char('token_hash', { length: 64 }).primaryKey(),
    userId: userId(),
    expiresAt: time('expires_at').notNull(),
    ...timestamps,
  },
  (t) => [index('sessions_expires_idx').on(t.expiresAt)],
);

export const authTokens = mysqlTable('auth_tokens', {
  id: id(),
  userId: userId(),
  purpose: mysqlEnum('purpose', ['invite', 'reset']).notNull(),
  tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: time('expires_at').notNull(),
  usedAt: time('used_at'),
  ...timestamps,
});

export const loginAttempts = mysqlTable('login_attempts', {
  /** Hash of the email address, the network address or both. */
  key: char('key', { length: 64 }).primaryKey(),
  attempts: int('attempts', { unsigned: true }).notNull(),
  windowStartedAt: time('window_started_at').notNull(),
  ...timestamps,
});

export const contentGroups = mysqlTable('content_groups', {
  id: id(),
  kind: mysqlEnum('kind', ['location', 'outfit']).notNull(),
  gender: gender('gender'),
  slug: slug().unique(),
  title: varchar('title', { length: 150 }).notNull(),
  sort: smallint('sort', { unsigned: true }).notNull(),
  ...softDelete,
});

export const blocks = mysqlTable(
  'blocks',
  {
    id: id(),
    kind: mysqlEnum('kind', ['shot', 'pose', 'gesture', 'expression', 'background', 'outfit']).notNull(),
    groupId: int('group_id', { unsigned: true }).references(() => contentGroups.id),
    slug: slug().unique(),
    code: varchar('code', { length: 8 }).unique(),
    title: varchar('title', { length: 150 }).notNull(),
    description: text('description').notNull(),
    payload: json<Block['payload']>()('payload').notNull(),
    sort: smallint('sort', { unsigned: true }).notNull(),
    ...softDelete,
  },
  (t) => [index('blocks_kind_idx').on(t.kind)],
);

export const images = mysqlTable(
  'images',
  {
    id: id(),
    source: mysqlEnum('source', ['static', 'upload']).notNull(),
    /** File name without extension: in the website for `static`, in the upload folder for `upload`. */
    path: varchar('path', { length: 100 }).notNull(),
    width: smallint('width', { unsigned: true }).notNull(),
    height: smallint('height', { unsigned: true }).notNull(),
    blockId: int('block_id', { unsigned: true }).references(() => blocks.id, { onDelete: 'set null' }),
    isPrimary: boolean('is_primary').notNull().default(false),
    ...softDelete,
  },
  (t) => [uniqueIndex('images_source_path_idx').on(t.source, t.path)],
);

export const characters = mysqlTable('characters', {
  id: id(),
  userId: userId(),
  name: varchar('name', { length: 100 }).notNull(),
  /** Danbooru tag, such as `tsunade \(naruto\)`. Prompts use it in place of the name. */
  tag: varchar('tag', { length: 200 }).notNull().default(''),
  gender: gender('gender').notNull(),
  hair: varchar('hair', { length: 300 }).notNull(),
  eyes: varchar('eyes', { length: 300 }).notNull(),
  extraTags: text('extra_tags').notNull(),
  ...softDelete,
});

const part = (name: string) => int(name, { unsigned: true }).references((): AnyMySqlColumn => blocks.id);

export const savedPrompts = mysqlTable(
  'saved_prompts',
  {
    id: id(),
    userId: userId(),
    title: varchar('title', { length: 150 }).notNull(),
    shotId: part('shot_id'),
    poseId: part('pose_id'),
    gestureId: part('gesture_id'),
    expressionId: part('expression_id'),
    outfitId: part('outfit_id'),
    backgroundId: part('background_id'),
    /** A copy, so later changes to the character do not change saved prompts. */
    character: json<CharacterTraits>()('character').notNull(),
    extraTags: text('extra_tags').notNull(),
    /**
     * The full text at the moment of the last save. Null for prompts saved before this column existed.
     * The website shows the current text instead, because parts can change after saving.
     */
    positivePrompt: mediumtext('positive_prompt'),
    negativePrompt: text('negative_prompt').notNull(),
    /** `auto` follows the current parts. `custom` keeps the text the person edited. */
    mode: mysqlEnum('mode', ['auto', 'custom']).notNull().default('auto'),
    customText: mediumtext('custom_text'),
    ...softDelete,
  },
  (t) => [index('saved_prompts_user_idx').on(t.userId, t.updatedAt)],
);

/** Number of rows changed by an update or delete. */
export const changed = (result: unknown) => (result as [{ affectedRows: number }])[0].affectedRows;
export const insertedId = (result: unknown) => (result as [{ insertId: number }])[0].insertId;
