import { readdir } from 'node:fs/promises';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assemblePrompt } from '../../src/shared/assemble';
import type { AdminBlock, AdminContent, AdminUser, Content, ContentImage, SavedPrompt } from '../../src/shared/api';
import { Catalog } from '../../src/shared/selection';
import { PASSWORD, startServer, type TestServer, tokenOf, type Visitor } from '../support/api';

let server: TestServer;
let admin: Visitor & { id: number };
let mira: Visitor & { id: number; email: string };
beforeAll(async () => {
  server = await startServer();
  [admin, mira] = [await server.member('boss', 'admin'), await server.member('mira')];
});
afterAll(() => server.stop());

it('is closed to everyone else', async () => {
  const requests: [string, string][] = [
    ['GET', '/users'], ['POST', '/users'], ['PUT', '/users/1'], ['DELETE', '/users/1'], ['POST', '/users/1/link'],
    ['POST', '/users/1/deactivate'], ['POST', '/users/1/restore'], ['GET', '/content'], ['POST', '/content'], ['PUT', '/content'],
    ['POST', '/content/archive'], ['GET', '/images'], ['POST', '/images'], ['PUT', '/images/1'], ['DELETE', '/images/1'],
  ];
  for (const [method, path] of requests) {
    expect((await mira.send(method, `/admin${path}`)).status, `${method} ${path}`).toBe(403);
    expect((await server.visitor().send(method, `/admin${path}`)).status, `${method} ${path}`).toBe(401);
  }
});

describe('users', () => {
  it('never shows password hashes, and refuses a second account for an address', async () => {
    const list = await admin.get<AdminUser[]>('/admin/users');
    expect(JSON.stringify(list.body)).not.toMatch(/argon|hash/i);
    expect(await admin.post('/admin/users', { email: 'MIRA@example.com', name: 'x', role: 'user' })).toMatchObject({ status: 409, body: { error: 'email_taken' } });
  });

  it('can be deactivated, restored, and deleted for good only when deactivated', async () => {
    const person = await server.member('gone');
    await person.post('/characters', { name: 'C', gender: 'male', hair: '', eyes: '', extraTags: '' });
    const link = await admin.post(`/admin/users/${person.id}/link`);
    expect(link.body.purpose).toBe('reset');
    const path = `/admin/users/${person.id}`;
    expect(await admin.delete(path, { email: person.email })).toMatchObject({ status: 409, body: { error: 'not_deactivated' } });

    expect((await admin.post(`${path}/deactivate`)).body.status).toBe('deactivated');
    expect((await person.get('/characters')).status).toBe(401);
    expect((await person.post('/auth/sign-in', { email: person.email, password: PASSWORD })).status).toBe(401);
    expect((await person.post('/auth/link', { token: tokenOf(link.body.url) })).status).toBe(410);
    expect((await admin.post(`${path}/link`)).status).toBe(404);

    expect((await admin.post(`${path}/restore`)).body.status).toBe('active');
    expect((await person.post('/auth/sign-in', { email: person.email, password: PASSWORD })).status).toBe(200);
    expect((await person.get('/characters')).body).toHaveLength(1);

    await admin.post(`${path}/deactivate`);
    expect((await admin.delete(path, { email: 'wrong@example.com' })).status).toBe(400);
    expect((await admin.delete(path, { email: person.email })).status).toBe(204);
    expect(await server.query(`SELECT COUNT(*) AS n FROM characters WHERE user_id = ${person.id}`)).toEqual([{ n: 0 }]);
  });

  it('always leaves one admin, even when two leave at once', async () => {
    const path = `/admin/users/${admin.id}`;
    expect(await admin.post(`${path}/deactivate`)).toMatchObject({ status: 409, body: { error: 'last_admin' } });
    expect(await admin.put(path, { name: 'boss', role: 'user' })).toMatchObject({ status: 409, body: { error: 'last_admin' } });
    // An invited admin can't sign in yet, so they do not count.
    await admin.post('/admin/users', { email: 'invited@example.com', name: 'Invited', role: 'admin' });
    expect((await admin.post(`${path}/deactivate`)).status).toBe(409);

    const second = await server.member('second', 'admin');
    const replies = await Promise.all([
      admin.put(`/admin/users/${second.id}`, { name: 'second', role: 'user' }),
      second.put(path, { name: 'boss', role: 'user' }),
    ]);
    expect(replies.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
    await server.query(`UPDATE users SET role = IF(id = ${admin.id}, 'admin', 'user')`);
  });
});

describe('content', () => {
  const rooftop = 'background/school-rooftop/daytime-breezy';
  const find = async (slug: string) => (await admin.get<AdminContent>('/admin/content')).body.blocks.find((b) => b.slug === slug)!;

  it('reaches saved prompts that are not custom, and counts them', async () => {
    const prompt = { title: 'P', parts: { background: rooftop }, character: { name: 'M', gender: 'female', hair: '', eyes: '', extraTags: '' }, extraTags: '', negativePrompt: '' };
    const { body: saved } = await mira.post<SavedPrompt>('/prompts', { ...prompt, mode: 'auto', customText: null });
    await mira.post('/prompts', { ...prompt, mode: 'custom', customText: 'frozen' });
    const block = await find(rooftop);
    expect(block.usedBy).toBe(1);
    const payload = { ...(block.payload as object), setting: 'a brand new rooftop' };
    const updated = await admin.put<AdminBlock>('/admin/content', { slug: rooftop, title: 'Changed', description: '', payload, updatedAt: block.updatedAt });
    expect(updated).toMatchObject({ status: 200, body: { title: 'Changed', payload } });

    const content = (await mira.get<Content>('/content')).body;
    const catalog = new Catalog(content.blocks, content.groups);
    const current = (await mira.get<SavedPrompt>(`/prompts/${saved.id}`)).body;
    const text = assemblePrompt({ character: current.character, parts: catalog.parts({ parts: current.parts, locked: [], chosen: [] }) }).text;
    expect(text).toContain('a brand new rooftop');
    expect((await mira.get<SavedPrompt[]>('/prompts')).body.find((p) => p.mode === 'custom')?.customText).toBe('frozen');

    // Another admin who still sees the old version must not overwrite this.
    const stale = await admin.put('/admin/content', { slug: rooftop, title: 'Old', description: '', payload, updatedAt: block.updatedAt });
    expect(stale).toMatchObject({ status: 409, body: { error: 'changed_elsewhere' } });
  });

  it('refuses a payload of another kind', async () => {
    const block = await find(rooftop);
    const reply = await admin.put('/admin/content', { slug: rooftop, title: 'x', description: '', payload: { tags: 'a' }, updatedAt: block.updatedAt });
    expect(reply).toMatchObject({ status: 400, body: { error: 'invalid_input' } });
  });

  it('adds parts with the next code, and new locations', async () => {
    const pose = { kind: 'pose', title: 'Hand stand', description: '', payload: { tags: 'handstand' } };
    const both = await Promise.all([admin.post('/admin/content', pose), admin.post('/admin/content', pose)]);
    expect(both.map((r) => r.body.code).sort()).toEqual(['A-15', 'A-16']);
    const payload = { setting: 's', lighting: 'l', colorGrade: 'c' };
    const place = await admin.post('/admin/content', { kind: 'background', newGroup: 'Volcano', title: 'Night', description: '', payload });
    expect(place.status).toBe(201);
    const again = await admin.post('/admin/content', { kind: 'background', group: place.body.group, title: 'Night', description: '', payload });
    expect(again.body).toMatchObject({ group: place.body.group, sort: 2 });
    const shot = { tags: 't', width: 832, height: 1216, pose: 'A-99', gesture: 'B-01', expression: null, plainBackground: false, note: null };
    expect((await admin.post('/admin/content', { kind: 'shot', title: 'S', description: '', payload: shot })).status).toBe(422);
    expect((await admin.post('/admin/content', { kind: 'shot', title: 'S', description: '', payload: { ...shot, pose: 'A-15' } })).body.code).toBe('S-27');
    const content = (await mira.get<Content>('/content')).body;
    expect(content.blocks).toHaveLength(325 + 5);
  });
});

describe('images', () => {
  const picture = (width = 40, height = 50) => sharp({ create: { width, height, channels: 3, background: '#336699' } });
  const list = async (slug: string) => (await mira.get<Content>('/content')).body.images.filter((i) => i.block === slug);

  it('accepts every kind of WebP and serves it to members only', async () => {
    const files = [
      await picture().webp().toBuffer(),
      await picture().webp({ lossless: true }).toBuffer(),
      await picture().ensureAlpha(0.5).webp().toBuffer(),
    ];
    for (const file of files) {
      const reply = await admin.post<ContentImage>('/admin/images', file);
      expect(reply).toMatchObject({ status: 201, body: { source: 'upload', width: 40, height: 50, block: null } });
      const url = `/media/${reply.body.path}.webp`;
      const served = await server.app.request(`/api${url}`, { headers: { cookie: mira.cookie } });
      expect(served.headers.get('content-type')).toBe('image/webp');
      expect(Buffer.from(await served.arrayBuffer()).equals(file)).toBe(true);
      expect((await server.visitor().get(url)).status).toBe(401);
    }
    expect(await readdir(server.uploads)).toHaveLength(files.length);
  });

  it('refuses anything else and leaves no file behind', async () => {
    const good = await picture().webp().toBuffer();
    const before = await readdir(server.uploads);
    const html = Buffer.from('<script>alert(1)</script>'.repeat(5));
    const bad = [await picture().png().toBuffer(), html, good.subarray(0, 40), Buffer.concat([good, html]), await picture(1700, 10).webp().toBuffer(), Buffer.alloc(0)];
    for (const file of bad) expect(await admin.post('/admin/images', file)).toMatchObject({ status: 422, body: { error: 'invalid_image' } });
    expect((await admin.post('/admin/images', Buffer.alloc(2 * 1024 * 1024 + 1))).status).toBe(413);
    expect(await readdir(server.uploads)).toEqual(before);
    for (const path of ['../package.json', '%2e%2e%2fpackage.json', `${'a'.repeat(32)}.webp`]) expect((await mira.get(`/media/${path}`)).status).toBe(404);
  });

  it('keeps exactly one main image per background', async () => {
    const [library, arcade] = ['background/library/quiet-daytime-study', 'background/arcade/night-neon-retro'];
    const spare = (await admin.get<ContentImage[]>('/admin/images')).body.filter((i) => !i.block);
    expect(spare.length).toBeGreaterThanOrEqual(62);
    const [a, b] = spare as [ContentImage, ContentImage];
    expect((await admin.put(`/admin/images/${a.id}`, { block: arcade })).body).toMatchObject({ block: arcade, isPrimary: true });
    expect((await admin.put(`/admin/images/${b.id}`, { block: arcade })).body.isPrimary).toBe(false);
    expect((await admin.put(`/admin/images/${b.id}`, { block: arcade, isPrimary: true })).body.isPrimary).toBe(true);
    expect((await list(arcade)).map((i) => [i.id, i.isPrimary])).toEqual([[a.id, false], [b.id, true]]);
    // Moving the main image away promotes the other one, and does not replace the main image over there.
    expect((await admin.put(`/admin/images/${b.id}`, { block: library })).body.isPrimary).toBe(false);
    expect((await list(arcade)).map((i) => i.isPrimary)).toEqual([true]);
    expect((await list(library)).filter((i) => i.isPrimary)).toHaveLength(1);
    expect((await admin.delete(`/admin/images/${a.id}`)).status).toBe(204);
    expect(await list(arcade)).toEqual([]);
    expect((await admin.put(`/admin/images/${b.id}`, { block: 'pose/a-01' })).status).toBe(422);
    expect((await admin.put(`/admin/images/${b.id}`, { block: null })).body).toMatchObject({ block: null, isPrimary: false });
  });
});
