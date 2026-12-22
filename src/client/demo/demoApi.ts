import { z } from 'zod';
import {
  type AccountLink,
  type AdminBlock,
  type AdminUser,
  type ApiClient,
  type ApiErrorCode,
  archiveBlockInput,
  assignImageInput,
  type Character,
  characterInput,
  type ContentImage,
  createBlockInput,
  createUserInput,
  deleteUserInput,
  type Me,
  type PromptInput,
  promptInput,
  type SavedPrompt,
  setPasswordInput,
  signInInput,
  updateBlockInput,
  updateMeInput,
  updateUserInput,
} from '../../shared/api';
import { assemblePrompt, type Parts } from '../../shared/assemble';
import { type Block, blockSchema, type ContentGroup, type Seed } from '../../shared/content';
import { SLOTS, type Slot } from '../../shared/selection';
import { slugify } from '../../shared/slug';
import { RefusedError } from '../api/http';

// The faster mode builds functions from text, which strict pages forbid.
z.config({ jitless: true });

type Owned<T> = T & { userId: number };
type StoredBlock = Block & { archived: boolean; updatedAt: string };
interface State {
  version: number;
  nextId: number;
  users: AdminUser[];
  links: { token: string; userId: number; purpose: AccountLink['purpose']; expiresAt: string }[];
  characters: Owned<Character>[];
  prompts: Owned<SavedPrompt>[];
  /** Only what differs from the content that comes with the app. */
  groups: ContentGroup[];
  blocks: Record<string, StoredBlock>;
  images: Record<number, Pick<ContentImage, 'block' | 'isPrimary'>>;
}

export const DEMO_ACCOUNTS = { user: 'user@example.com', admin: 'admin@example.com' } as const;
export const STATE_KEY = 'promptbuilder:demo:data';
export const SESSION_KEY = 'promptbuilder:demo:session';
const VERSION = 1;
const START = '2026-01-01T00:00:00.000Z';
const DAY = 86_400_000;
const LETTERS = { shot: 'S', pose: 'A', gesture: 'B', expression: 'C' } as const;

const initialState = (): State => ({
  version: VERSION,
  nextId: 1000,
  users: [
    { id: 1, email: DEMO_ACCOUNTS.admin, name: 'Demo admin', role: 'admin', status: 'active', lastSignInAt: null },
    { id: 2, email: DEMO_ACCOUNTS.user, name: 'Demo user', role: 'user', status: 'active', lastSignInAt: null },
  ],
  links: [],
  characters: [],
  prompts: [],
  groups: [],
  blocks: {},
  images: {},
});

const refuse = (code: ApiErrorCode, detail?: string): never => {
  throw new RefusedError(code, detail);
};
function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  return refuse('invalid_input', issue && `${issue.path.join('.')}: ${issue.message}`);
}

export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface DemoOptions {
  seed: Seed;
  /** Holds everything people save. */
  data: KeyValueStore;
  /** Holds who is signed in. */
  session: KeyValueStore;
  /** Address of the website, without a slash at the end. */
  appUrl: string;
}

/** Follows the rules of the server, but keeps everything in the browser. */
export function createDemoApi({ seed, data, session, appUrl }: DemoOptions): ApiClient {
  // --- Storage ---

  function read(): State {
    try {
      const state = JSON.parse(data.getItem(STATE_KEY) ?? 'null') as State | null;
      if (state?.version === VERSION) return state;
    } catch {
      // Damaged data can't be used, so the demo starts again.
    }
    return initialState();
  }
  /** Runs a change on fresh data, so two open tabs do not undo each other. Nothing is kept if it fails. */
  function change<T>(work: (state: State) => T): T {
    const state = read();
    const result = work(state);
    try {
      data.setItem(STATE_KEY, JSON.stringify(state));
    } catch {
      refuse('limit_reached');
    }
    return structuredClone(result);
  }
  const now = () => new Date().toISOString();
  /** Later than `before`, even within the same millisecond, so stale edits are always noticed. */
  const after = (before: string) => new Date(Math.max(Date.now(), Date.parse(before) + 1)).toISOString();
  const randomHex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');

  // --- People ---

  const toMe = ({ id, email, name, role }: AdminUser): Me => ({ id, email, name, role });
  function findMe(state: State): AdminUser | null {
    const id = Number(session.getItem(SESSION_KEY));
    return state.users.find((u) => u.id === id && u.status === 'active') ?? null;
  }
  const signedIn = (state: State): AdminUser => findMe(state) ?? refuse('signed_out');
  function admin(state: State): AdminUser {
    const me = signedIn(state);
    return me.role === 'admin' ? me : refuse('forbidden');
  }
  const getUser = (state: State, id: number) => state.users.find((u) => u.id === id) ?? refuse('not_found');
  function keepAnAdmin(state: State, id: number) {
    const admins = state.users.filter((u) => u.role === 'admin' && u.status === 'active');
    if (admins.length === 1 && admins[0]!.id === id) refuse('last_admin');
  }
  function enter(user: AdminUser): Me {
    user.lastSignInAt = now();
    session.setItem(SESSION_KEY, String(user.id));
    return toMe(user);
  }
  function newLink(state: State, user: AdminUser): AccountLink {
    const purpose = user.status === 'invited' ? 'invite' : 'reset';
    const token = randomHex(16);
    const expiresAt = new Date(Date.now() + (purpose === 'invite' ? 7 * DAY : DAY / 24)).toISOString();
    state.links = [...state.links.filter((l) => l.userId !== user.id), { token, userId: user.id, purpose, expiresAt }];
    return { url: `${appUrl}/${purpose === 'invite' ? 'accept-invite' : 'reset-password'}#token=${token}`, purpose, expiresAt, emailed: false };
  }
  function findLink(state: State, token: string) {
    const link = state.links.find((l) => l.token === token && l.expiresAt > now());
    const user = link && state.users.find((u) => u.id === link.userId && u.status !== 'deactivated');
    return link && user ? { link, user } : refuse('link_expired');
  }

  // --- Content ---

  const seedBlocks = new Map(seed.blocks.map((b): [string, StoredBlock] => [b.slug, { ...b, archived: false, updatedAt: START }]));
  const allGroups = (state: State) => [...seed.groups, ...state.groups];
  const getBlock = (state: State, slug: string): StoredBlock | undefined => state.blocks[slug] ?? seedBlocks.get(slug);
  function allBlocks(state: State): StoredBlock[] {
    const groupSort = new Map(allGroups(state).map((g) => [g.slug, g.sort]));
    const added = Object.values(state.blocks).filter((b) => !seedBlocks.has(b.slug));
    const place = (b: Block) => (b.group ? (groupSort.get(b.group) ?? 0) : -1);
    return [...[...seedBlocks.keys()].map((slug) => getBlock(state, slug)!), ...added].sort((a, b) => place(a) - place(b) || a.sort - b.sort);
  }
  const allImages = (state: State): ContentImage[] =>
    seed.images.map((image, index) => ({
      id: index + 1,
      source: 'static',
      path: image.id,
      width: image.width,
      height: image.height,
      block: image.block,
      isPrimary: !!image.block,
      ...state.images[index + 1],
    }));
  const withUsage = (state: State, block: StoredBlock): AdminBlock => ({
    ...block,
    usedBy: state.prompts.filter((p) => p.mode === 'auto' && p.parts[block.kind] === block.slug).length,
  });
  function checkShotCodes(state: State, block: Block) {
    if (block.kind !== 'shot') return;
    const known = new Set(allBlocks(state).map((b) => b.code));
    for (const code of [block.payload.pose, block.payload.gesture, block.payload.expression]) if (code && !known.has(code)) refuse('unknown_part', code);
  }
  function choosePrimary(state: State, block: string, preferred?: number) {
    const members = allImages(state).filter((i) => i.block === block);
    const primary = preferred ?? members.find((i) => i.isPrimary)?.id ?? members[0]?.id;
    for (const { id } of members) state.images[id] = { block, isPrimary: id === primary };
  }

  // --- Characters and prompts ---

  function own<T extends Owned<{ id: number }>>(state: State, list: T[], id: number): T {
    const me = signedIn(state);
    return list.find((item) => item.id === id && item.userId === me.id) ?? refuse('not_found');
  }
  function publicItem<T>({ userId, ...item }: Owned<T>): T {
    return item as T;
  }
  function checkPrompt(state: State, input: PromptInput, before?: SavedPrompt): Omit<SavedPrompt, 'id' | 'updatedAt'> {
    const parts: Partial<Record<Slot, string>> = {};
    const chosen: Partial<Record<Slot, Block>> = {};
    const groups = new Map(allGroups(state).map((g) => [g.slug, g]));
    for (const slot of SLOTS) {
      const slug = input.parts[slot];
      if (!slug) continue;
      const block = getBlock(state, slug);
      if (block?.kind !== slot) return refuse('unknown_part', slot);
      if (block.archived && before?.parts[slot] !== slug) refuse('archived_part', slot);
      const gender = block.group ? groups.get(block.group)?.gender : null;
      if (gender && gender !== input.character.gender) refuse('wrong_gender', slot);
      parts[slot] = slug;
      chosen[slot] = block;
    }
    const positivePrompt =
      input.customText ?? assemblePrompt({ character: input.character, parts: chosen as Parts, extraTags: input.extraTags }).text;
    return { ...input, parts, positivePrompt };
  }

  /** Everything runs at once, but callers expect promises, and errors as rejections. */
  const run = async <T>(work: () => T): Promise<T> => work();
  const view = <T>(work: (state: State) => T) => run(() => work(read()));
  const edit = <T>(work: (state: State) => T) => run(() => change(work));

  return {
    authOptions: () => run(() => ({ emailEnabled: false })),
    me: () =>
      view((state) => {
        const me = findMe(state);
        return me && toMe(me);
      }),
    signIn: (input) =>
      edit((state) => {
        // No password is checked or kept: this only decides whose data to show.
        const { email } = parse(signInInput, input);
        return enter(state.users.find((u) => u.email === email && u.status === 'active') ?? refuse('wrong_credentials'));
      }),
    signOut: () => run(() => session.removeItem(SESSION_KEY)),
    forgotPassword: () => run(() => undefined),
    inspectLink: ({ token }) =>
      view((state) => {
        const { link, user } = findLink(state, token);
        return { purpose: link.purpose, email: user.email, expiresAt: link.expiresAt };
      }),
    setPassword: (input) =>
      edit((state) => {
        const { user } = findLink(state, parse(setPasswordInput, input).token);
        state.links = state.links.filter((l) => l.userId !== user.id);
        user.status = 'active';
        return enter(user);
      }),
    changePassword: () => run(() => refuse('forbidden')),
    updateMe: (input) =>
      edit((state) => {
        const me = signedIn(state);
        me.name = parse(updateMeInput, input).name;
        return toMe(me);
      }),

    content: () =>
      view((state) => {
        signedIn(state);
        return {
          groups: allGroups(state),
          blocks: allBlocks(state).map(({ updatedAt, ...block }) => block),
          images: allImages(state).filter((i) => i.block),
        };
      }),

    characters: () =>
      view((state) => {
        const me = signedIn(state);
        return state.characters
          .filter((c) => c.userId === me.id)
          .map(publicItem)
          .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
      }),
    saveCharacter: (input, id) =>
      edit((state) => {
        const me = signedIn(state);
        const values = parse(characterInput, input);
        if (id !== undefined) return publicItem(Object.assign(own(state, state.characters, id), values, { updatedAt: now() }));
        const created = { ...values, id: state.nextId++, updatedAt: now(), userId: me.id };
        state.characters.push(created);
        return publicItem(created);
      }),
    deleteCharacter: (id) =>
      edit((state) => {
        const { id: found } = own(state, state.characters, id);
        state.characters = state.characters.filter((c) => c.id !== found);
      }),

    prompts: () =>
      view((state) => {
        const me = signedIn(state);
        return state.prompts
          .filter((p) => p.userId === me.id)
          .map(publicItem)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id);
      }),
    prompt: (id) => view((state) => publicItem(own(state, state.prompts, id))),
    savePrompt: (input, id) =>
      edit((state) => {
        const me = signedIn(state);
        const values = parse(promptInput, input);
        if (id !== undefined) {
          const before = own(state, state.prompts, id);
          return publicItem(Object.assign(before, checkPrompt(state, values, before), { updatedAt: after(before.updatedAt) }));
        }
        const created = { ...checkPrompt(state, values), id: state.nextId++, updatedAt: now(), userId: me.id };
        state.prompts.push(created);
        return publicItem(created);
      }),
    deletePrompt: (id) =>
      edit((state) => {
        const { id: found } = own(state, state.prompts, id);
        state.prompts = state.prompts.filter((p) => p.id !== found);
      }),

    admin: {
      users: () =>
        view((state) => {
          admin(state);
          return [...state.users].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
        }),
      createUser: (input) =>
        edit((state) => {
          admin(state);
          const values = parse(createUserInput, input);
          if (state.users.some((u) => u.email === values.email)) refuse('email_taken');
          const user: AdminUser = { ...values, id: state.nextId++, status: 'invited', lastSignInAt: null };
          state.users.push(user);
          return { user, link: newLink(state, user) };
        }),
      createLink: (id) =>
        edit((state) => {
          admin(state);
          const user = getUser(state, id);
          return user.status === 'deactivated' ? refuse('not_found') : newLink(state, user);
        }),
      updateUser: (id, input) =>
        edit((state) => {
          admin(state);
          const values = parse(updateUserInput, input);
          if (values.role !== 'admin') keepAnAdmin(state, id);
          return Object.assign(getUser(state, id), values);
        }),
      deactivateUser: (id) =>
        edit((state) => {
          admin(state);
          keepAnAdmin(state, id);
          const user = getUser(state, id);
          state.links = state.links.filter((l) => l.userId !== id);
          user.status = 'deactivated';
          return user;
        }),
      restoreUser: (id) =>
        edit((state) => {
          admin(state);
          const user = getUser(state, id);
          // Someone who never signed in has not accepted the invite yet.
          const hasSignedIn = user.lastSignInAt !== null || Object.values<string>(DEMO_ACCOUNTS).includes(user.email);
          user.status = hasSignedIn ? 'active' : 'invited';
          return user;
        }),
      deleteUser: (id, input) =>
        edit((state) => {
          admin(state);
          const { email } = parse(deleteUserInput, input);
          const user = getUser(state, id);
          if (user.status !== 'deactivated') refuse('not_deactivated');
          if (user.email !== email) refuse('invalid_input', 'email: does not match this account');
          state.users = state.users.filter((u) => u.id !== id);
          state.characters = state.characters.filter((c) => c.userId !== id);
          state.prompts = state.prompts.filter((p) => p.userId !== id);
        }),

      content: () =>
        view((state) => {
          admin(state);
          return { groups: allGroups(state), blocks: allBlocks(state).map((b) => withUsage(state, b)) };
        }),
      createBlock: (input) =>
        edit((state) => {
          admin(state);
          const values = parse(createBlockInput, input);
          const { kind, title, description, payload } = values;
          const newSlug = (type: string, name: string) => `${type}/${slugify(name).slice(0, 100).replace(/-$/, '') || 'part'}-${randomHex(4)}`;
          let group: string | null = null;
          if ('newGroup' in values) {
            const last = Math.max(0, ...allGroups(state).flatMap((g) => (g.kind === 'location' ? [g.sort] : [])));
            group = newSlug('location', values.newGroup);
            state.groups.push({ kind: 'location', gender: null, slug: group, title: values.newGroup, sort: last + 1 });
          } else if ('group' in values) {
            group = values.group;
            const wanted = kind === 'outfit' ? 'outfit' : 'location';
            if (allGroups(state).find((g) => g.slug === group)?.kind !== wanted) refuse('unknown_part', 'group');
          }
          const siblings = allBlocks(state).filter((b) => b.kind === kind && b.group === group);
          const sort = Math.max(0, ...siblings.map((b) => b.sort)) + 1;
          if (kind in LETTERS && sort > 99) refuse('limit_reached');
          const code = kind in LETTERS ? `${LETTERS[kind as keyof typeof LETTERS]}-${String(sort).padStart(2, '0')}` : null;
          const block = blockSchema.parse({ kind, slug: newSlug(kind, title), code, group, title, description, sort, payload });
          checkShotCodes(state, block);
          const stored: StoredBlock = { ...block, archived: false, updatedAt: now() };
          state.blocks[block.slug] = stored;
          return withUsage(state, stored);
        }),
      updateBlock: (input) =>
        edit((state) => {
          admin(state);
          const { slug, title, description, payload, updatedAt } = parse(updateBlockInput, input);
          const before = getBlock(state, slug) ?? refuse('not_found');
          const block = parse(blockSchema, { ...before, title, description, payload });
          checkShotCodes(state, block);
          if (before.updatedAt !== updatedAt) refuse('changed_elsewhere');
          const stored: StoredBlock = { ...block, archived: before.archived, updatedAt: after(before.updatedAt) };
          state.blocks[slug] = stored;
          return withUsage(state, stored);
        }),
      archiveBlock: (input) =>
        edit((state) => {
          admin(state);
          const { slug, archived } = parse(archiveBlockInput, input);
          const before = getBlock(state, slug) ?? refuse('not_found');
          const stored: StoredBlock = { ...before, archived, updatedAt: after(before.updatedAt) };
          state.blocks[slug] = stored;
          return withUsage(state, stored);
        }),

      images: () =>
        view((state) => {
          admin(state);
          return allImages(state);
        }),
      assignImage: (id, input) =>
        edit((state) => {
          admin(state);
          const { block, isPrimary } = parse(assignImageInput, input);
          const find = () => allImages(state).find((i) => i.id === id) ?? refuse('not_found');
          const before = find();
          if (block && getBlock(state, block)?.kind !== 'background') refuse('unknown_part', 'block');
          const moved = before.block !== block;
          state.images[id] = { block, isPrimary: moved ? false : before.isPrimary };
          if (moved && before.block) choosePrimary(state, before.block);
          if (block) choosePrimary(state, block, isPrimary ? id : undefined);
          return find();
        }),
      // Files would fill the browser's storage quickly, so the demo leaves them out.
      uploadImage: () => run(() => refuse('forbidden')),
      deleteImage: () => run(() => refuse('forbidden')),
    },
  };
}
