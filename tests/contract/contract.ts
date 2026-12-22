import { beforeAll, describe, expect, it } from 'vitest';
import type { AdminBlock, ApiClient, ApiErrorCode, CreateBlockInput, PromptInput } from '../../src/shared/api';
import type { Seed } from '../../src/shared/content';

export interface Setup {
  /** Two visitors of the same website, not signed in yet. */
  one: ApiClient;
  two: ApiClient;
  /** Signs in with an account that exists from the start. */
  enter(api: ApiClient, who: 'user' | 'admin'): Promise<unknown>;
  seed: Seed;
}

/** What the website relies on. The server and the demo both have to pass. */
export function describeContract(name: string, setUp: () => Promise<Setup>) {
  describe(`${name} as a data source`, () => {
    let member: ApiClient;
    let admin: ApiClient;
    let seed: Seed;
    let enter: Setup['enter'];
    beforeAll(async () => {
      const setup = await setUp();
      ({ one: member, two: admin, seed, enter } = setup);
    });
    const refused = (work: Promise<unknown>, code: ApiErrorCode) => expect(work).rejects.toMatchObject({ code });
    /** Watches all of them at once, so none fails unnoticed while another is still running. */
    const allRefused = (works: Promise<unknown>[], code: ApiErrorCode) => Promise.all(works.map((work) => refused(work, code)));

    const traits = { name: 'Tsunade', tag: 'tsunade \\(naruto\\)', gender: 'female', hair: 'blonde hair', eyes: 'brown eyes', extraTags: '' } as const;
    const rooftop = 'background/school-rooftop/daytime-breezy';
    const prompt = (changes: Partial<PromptInput> = {}): PromptInput => ({
      title: 'Rooftop',
      parts: { shot: 'shot/02-heroic-villain-angle', background: rooftop },
      character: traits,
      extraTags: 'wind',
      negativePrompt: 'lowres',
      mode: 'auto',
      customText: null,
      ...changes,
    });

    it('is closed until someone signs in', async () => {
      expect(await member.me()).toBeNull();
      await allRefused([member.content(), member.characters(), member.prompts(), member.admin.users(), member.updateMe({ name: 'x' })], 'signed_out');
      await refused(member.signIn({ email: 'nobody@example.com', password: 'x' }), 'wrong_credentials');
      await enter(member, 'user');
      await enter(admin, 'admin');
      expect(await member.me()).toMatchObject({ role: 'user' });
      expect(await admin.me()).toMatchObject({ role: 'admin' });
    });

    it('keeps admin work away from members', async () => {
      await allRefused([
        member.admin.users(),
        member.admin.content(),
        member.admin.images(),
        member.admin.archiveBlock({ slug: rooftop, archived: true }),
        member.admin.deactivateUser(1),
      ], 'forbidden');
    });

    it('offers all content in the same order', async () => {
      const content = await member.content();
      const sorts = new Map(seed.groups.map((g) => [g.slug, g.sort]));
      const place = (group: string | null) => (group ? sorts.get(group)! : -1);
      const expected = [...seed.blocks].sort((a, b) => place(a.group) - place(b.group) || a.sort - b.sort).map((b) => b.slug);
      expect(content.blocks.map((b) => b.slug)).toEqual(expected);
      expect(content.blocks[0]).toEqual({ ...seed.blocks.find((b) => b.slug === expected[0]), archived: false });
      expect(content.images).toHaveLength(64);
      expect(content.images.every((i) => i.isPrimary && i.source === 'static')).toBe(true);
      expect(content.groups).toHaveLength(seed.groups.length);
    });

    it('stores characters for one person', async () => {
      const saved = await member.saveCharacter({ ...traits, name: '  Tsunade ' });
      expect(saved).toEqual({ ...traits, id: expect.any(Number), updatedAt: expect.any(String) });
      expect(await member.saveCharacter({ ...traits, hair: 'grey hair' }, saved.id)).toMatchObject({ id: saved.id, hair: 'grey hair' });
      await member.saveCharacter({ ...traits, name: 'Aoi' });
      expect((await member.characters()).map((c) => c.name)).toEqual(['Aoi', 'Tsunade']);
      expect(await admin.characters()).toEqual([]);
      await refused(admin.saveCharacter(traits, saved.id), 'not_found');
      await refused(admin.deleteCharacter(saved.id), 'not_found');
      await refused(member.saveCharacter({ ...traits, name: ' ' }), 'invalid_input');
      await member.deleteCharacter(saved.id);
      await refused(member.deleteCharacter(saved.id), 'not_found');
    });

    it('stores prompts for one person, with their full text', async () => {
      const saved = await member.savePrompt(prompt());
      expect(saved).toEqual({ ...prompt(), id: expect.any(Number), updatedAt: expect.any(String), positivePrompt: expect.any(String) });
      expect(saved.positivePrompt).toMatch(/1girl, tsunade \\\(naruto\\\), blonde hair[\s\S]*wind,\nBREAK\n/);
      const custom = prompt({ title: 'Mine', mode: 'custom', customText: 'my text', parts: { shot: null } });
      expect(await member.savePrompt(custom, saved.id)).toMatchObject({ title: 'Mine', parts: {}, positivePrompt: 'my text' });
      const second = await member.savePrompt(prompt({ title: 'Second' }));
      expect((await member.prompts()).map((p) => p.title)).toEqual(['Second', 'Mine']);
      expect(await member.prompt(second.id)).toEqual(second);
      expect(await admin.prompts()).toEqual([]);
      await allRefused([admin.prompt(saved.id), admin.savePrompt(prompt(), saved.id), admin.deletePrompt(saved.id)], 'not_found');
      await member.deletePrompt(saved.id);
      await member.deletePrompt(second.id);
      expect(await member.prompts()).toEqual([]);
    });

    it('refuses prompts that do not fit', async () => {
      await refused(member.savePrompt(prompt({ parts: { shot: rooftop } })), 'unknown_part');
      await refused(member.savePrompt(prompt({ parts: { pose: 'pose/nope' } })), 'unknown_part');
      await refused(member.savePrompt(prompt({ parts: { outfit: 'outfit/male/everyday-clothes-casual/a-cozy-streetwear' } })), 'wrong_gender');
      await refused(member.savePrompt(prompt({ mode: 'custom' })), 'invalid_input');
      await refused(member.savePrompt(prompt({ title: '' })), 'invalid_input');
    });

    it('archives parts without touching prompts that use them', async () => {
      const parts = { gesture: 'gesture/b-06' };
      const saved = await member.savePrompt(prompt({ parts }));
      const usage = async () => (await admin.admin.content()).blocks.find((b) => b.slug === parts.gesture)!;
      expect((await usage()).usedBy).toBe(1);
      expect(await admin.admin.archiveBlock({ slug: parts.gesture, archived: true })).toMatchObject({ archived: true, usedBy: 1 });
      expect((await member.content()).blocks.find((b) => b.slug === parts.gesture)?.archived).toBe(true);
      expect((await member.savePrompt(prompt({ parts, title: 'Again' }), saved.id)).parts).toEqual(parts);
      await refused(member.savePrompt(prompt({ parts })), 'archived_part');
      await member.savePrompt(prompt({ parts: {} }), saved.id);
      await refused(member.savePrompt(prompt({ parts }), saved.id), 'archived_part');
      await admin.admin.archiveBlock({ slug: parts.gesture, archived: false });
      expect((await usage()).usedBy).toBe(0);
      await member.deletePrompt(saved.id);
      await refused(admin.admin.archiveBlock({ slug: 'pose/nope', archived: true }), 'not_found');
    });

    it('edits content, and notices when someone else was first', async () => {
      const block = (await admin.admin.content()).blocks.find((b) => b.slug === rooftop)!;
      const edit = (from: AdminBlock, payload: unknown) =>
        admin.admin.updateBlock({ slug: from.slug, title: from.title, description: from.description, payload, updatedAt: from.updatedAt });
      const payload = { ...block.payload, setting: 'a new roof' };
      const updated = await edit(block, payload);
      expect(updated).toMatchObject({ payload, sort: block.sort, group: block.group });
      await refused(edit(block, payload), 'changed_elsewhere');
      await refused(edit(updated, { tags: 'x' }), 'invalid_input');
      expect((await member.content()).blocks.find((b) => b.slug === rooftop)?.payload).toEqual(payload);
      await edit(updated, block.payload);
    });

    it('adds content with the next code', async () => {
      const add = (input: CreateBlockInput) => admin.admin.createBlock(input);
      const base = { title: 'Hand stand', description: '' };
      expect(await add({ ...base, kind: 'pose', payload: { tags: 'handstand' } })).toMatchObject({ code: 'A-15', sort: 15, group: null, usedBy: 0 });
      expect((await add({ ...base, kind: 'pose', payload: { tags: 'handstand' } })).code).toBe('A-16');
      const payload = { setting: 's', lighting: 'l', colorGrade: 'c' };
      const place = await add({ ...base, kind: 'background', newGroup: 'Lighthouse', payload });
      expect((await admin.admin.content()).groups.find((g) => g.slug === place.group)).toMatchObject({ title: 'Lighthouse', sort: 36, gender: null });
      expect(await add({ ...base, kind: 'background', group: place.group!, payload })).toMatchObject({ group: place.group, sort: 2, code: null });
      await refused(add({ ...base, kind: 'background', group: 'outfit/male/bar-outfit', payload }), 'unknown_part');
      const shot = { tags: 't', width: 1, height: 1, pose: 'A-99', gesture: 'B-01', expression: null, plainBackground: false, note: null };
      await refused(add({ ...base, kind: 'shot', payload: shot }), 'unknown_part');
      expect((await add({ ...base, kind: 'shot', payload: { ...shot, pose: 'A-15' } })).code).toBe('S-27');
    });

    it('keeps one main image per background', async () => {
      const arcade = 'background/arcade/night-neon-retro';
      const [a, b] = (await admin.admin.images()).filter((i) => !i.block);
      expect(await admin.admin.assignImage(a!.id, { block: arcade })).toMatchObject({ block: arcade, isPrimary: true });
      expect((await admin.admin.assignImage(b!.id, { block: arcade })).isPrimary).toBe(false);
      expect((await admin.admin.assignImage(b!.id, { block: arcade, isPrimary: true })).isPrimary).toBe(true);
      const shown = async () => (await member.content()).images.filter((i) => i.block === arcade).map((i) => [i.id, i.isPrimary]);
      expect(await shown()).toEqual([[a!.id, false], [b!.id, true]]);
      expect(await admin.admin.assignImage(b!.id, { block: null })).toMatchObject({ block: null, isPrimary: false });
      expect(await shown()).toEqual([[a!.id, true]]);
      await admin.admin.assignImage(a!.id, { block: null });
      await refused(admin.admin.assignImage(a!.id, { block: 'pose/a-01' }), 'unknown_part');
      await refused(admin.admin.assignImage(999_999, { block: null }), 'not_found');
    });

    it('takes a user from invite to deletion', async () => {
      const input = { email: 'Lena@example.com', name: 'Lena', role: 'user' } as const;
      const { user, link } = await admin.admin.createUser(input);
      expect(user).toMatchObject({ email: 'lena@example.com', status: 'invited', lastSignInAt: null });
      await refused(admin.admin.createUser(input), 'email_taken');
      const newer = await admin.admin.createLink(user.id);
      const token = (url: string) => url.split('#token=')[1]!;
      expect(newer.url).toContain('/accept-invite#token=');
      await refused(member.inspectLink({ token: token(link.url) }), 'link_expired');
      expect(await member.inspectLink({ token: token(newer.url) })).toMatchObject({ purpose: 'invite', email: 'lena@example.com' });

      await member.signOut();
      expect(await member.me()).toBeNull();
      await refused(member.setPassword({ token: token(newer.url), password: 'short' }), 'invalid_input');
      expect(await member.setPassword({ token: token(newer.url), password: 'a long password' })).toMatchObject({ id: user.id, name: 'Lena' });
      await refused(member.setPassword({ token: token(newer.url), password: 'a long password' }), 'link_expired');
      expect(await member.updateMe({ name: 'Lena B' })).toMatchObject({ name: 'Lena B' });
      await member.saveCharacter(traits);
      expect((await admin.admin.createLink(user.id)).purpose).toBe('reset');

      await refused(admin.admin.deleteUser(user.id, { email: input.email }), 'not_deactivated');
      expect((await admin.admin.deactivateUser(user.id)).status).toBe('deactivated');
      expect(await member.me()).toBeNull();
      await refused(admin.admin.createLink(user.id), 'not_found');
      expect((await admin.admin.restoreUser(user.id)).status).toBe('active');
      expect(await admin.admin.updateUser(user.id, { name: 'Lena', role: 'admin' })).toMatchObject({ role: 'admin' });
      await admin.admin.deactivateUser(user.id);
      await refused(admin.admin.deleteUser(user.id, { email: 'other@example.com' }), 'invalid_input');
      await admin.admin.deleteUser(user.id, { email: input.email });
      expect((await admin.admin.users()).some((u) => u.id === user.id)).toBe(false);
    });

    it('always keeps an admin', async () => {
      const me = (await admin.me())!;
      await refused(admin.admin.deactivateUser(me.id), 'last_admin');
      await refused(admin.admin.updateUser(me.id, { name: me.name, role: 'user' }), 'last_admin');
    });
  });
}
