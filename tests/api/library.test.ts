import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminContent, Content, PromptInput, SavedPrompt } from '../../src/shared/api';
import { assemblePrompt } from '../../src/shared/assemble';
import { Catalog } from '../../src/shared/selection';
import { startServer, type TestServer, type Visitor } from '../support/api';
import { seed, slugOf } from '../support/seed';

let server: TestServer;
let admin: Visitor;
let mira: Visitor;
let other: Visitor;
beforeAll(async () => {
  server = await startServer();
  [admin, mira, other] = [await server.member('boss', 'admin'), await server.member('mira'), await server.member('other')];
});
afterAll(() => server.stop());

const traits = { name: 'Tsunade', tag: 'tsunade \\(naruto\\)', gender: 'female', hair: 'silver hair', eyes: 'grey eyes', extraTags: '' } as const;
const input = (changes: Partial<PromptInput> = {}): PromptInput => ({
  title: 'Rooftop 屋上 🎭',
  parts: { shot: slugOf('S-02'), pose: slugOf('A-01'), background: 'background/school-rooftop/daytime-breezy' },
  character: traits,
  extraTags: 'wind',
  negativePrompt: 'lowres',
  mode: 'auto',
  customText: null,
  ...changes,
});

it('serves all content to members only, compressed and with a version tag', async () => {
  expect((await server.visitor().get('/content')).status).toBe(401);
  const reply = await mira.get<Content>('/content');
  expect([reply.body.blocks.length, reply.body.groups.length, reply.body.images.length]).toEqual([325, 81, 64]);
  expect(reply.body.blocks.every((b) => typeof b.payload === 'object' && !b.archived)).toBe(true);
  const etag = reply.headers.get('etag')!;
  expect((await mira.send('GET', '/content', undefined, { 'if-none-match': etag })).status).toBe(304);
  const raw = await server.app.request('/api/content', { headers: { cookie: mira.cookie, 'accept-encoding': 'gzip' } });
  expect(raw.headers.get('content-encoding')).toBe('gzip');
  expect((await raw.arrayBuffer()).byteLength).toBeLessThan(150_000);
});

describe('saved prompts', () => {
  it('can be saved, changed, listed and deleted', async () => {
    const saved = await mira.post<SavedPrompt>('/prompts', input());
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject(input());
    const path = `/prompts/${saved.body.id}`;
    const custom = input({ title: 'Mine', mode: 'custom', customText: 'my text\nBREAK\nscene', parts: { outfit: null } });
    expect((await mira.put(path, custom)).body).toMatchObject({ title: 'Mine', customText: 'my text\nBREAK\nscene', parts: {} });
    expect((await mira.get<SavedPrompt[]>('/prompts')).body.map((p) => p.title)).toEqual(['Mine']);
    expect((await mira.delete(path)).status).toBe(204);
    expect((await mira.get(path)).status).toBe(404);
    expect((await mira.delete(path)).status).toBe(404);
  });

  it('keep the full text of the last save, while the current text follows the parts', async () => {
    const slug = 'background/school-rooftop/daytime-breezy';
    const saved = await mira.post<SavedPrompt>('/prompts', input({ title: 'Full text' }));
    const text = saved.body.positivePrompt!;
    const catalog = new Catalog(seed.blocks, seed.groups);
    const parts = catalog.parts({ parts: saved.body.parts, locked: [], chosen: [] });
    expect(text).toBe(assemblePrompt({ character: traits, parts, extraTags: 'wind' }).text);
    expect(text).toMatch(/1girl, tsunade \\\(naruto\\\)[\s\S]*wind,\nBREAK\n/);

    const path = `/prompts/${saved.body.id}`;
    const { body } = await admin.get<AdminContent>('/admin/content');
    const block = body.blocks.find((b) => b.slug === slug)!;
    await admin.put('/admin/content', { ...block, payload: { ...block.payload, setting: 'a new roof' } });
    expect((await mira.get<SavedPrompt>(path)).body.positivePrompt).toBe(text);
    expect((await mira.put<SavedPrompt>(path, input())).body.positivePrompt).toContain('a new roof');
    const custom = input({ mode: 'custom', customText: 'my text' });
    expect((await mira.put<SavedPrompt>(path, custom)).body.positivePrompt).toBe('my text');

    // Saved before the column existed.
    await server.query(`UPDATE saved_prompts SET positive_prompt = NULL WHERE id = ${saved.body.id}`);
    expect((await mira.get<SavedPrompt>(path)).body.positivePrompt).toBeNull();
    await mira.delete(path);
  });

  it('belong to one person, admins included', async () => {
    const { body } = await mira.post<SavedPrompt>('/prompts', input({ title: 'Private' }));
    for (const stranger of [other, admin]) {
      const path = `/prompts/${body.id}`;
      expect((await stranger.get<SavedPrompt[]>('/prompts')).body).toEqual([]);
      expect([(await stranger.get(path)).status, (await stranger.put(path, input())).status, (await stranger.delete(path)).status]).toEqual([404, 404, 404]);
    }
    expect((await mira.get<SavedPrompt>(`/prompts/${body.id}`)).body.title).toBe('Private');
  });

  it('refuse input that does not fit', async () => {
    const outfit = 'outfit/male/everyday-clothes-casual/a-cozy-streetwear';
    const cases: [unknown, number, string][] = [
      [input({ parts: { shot: slugOf('A-01') } }), 422, 'unknown_part'],
      [input({ parts: { shot: 'shot/nope' } }), 422, 'unknown_part'],
      [input({ parts: { outfit } }), 422, 'wrong_gender'],
      [input({ mode: 'custom' }), 400, 'invalid_input'],
      [input({ customText: 'left over' }), 400, 'invalid_input'],
      [input({ title: '  ' }), 400, 'invalid_input'],
      [{ ...input(), parts: { hat: 'x' } }, 400, 'invalid_input'],
      ['text', 400, 'invalid_input'],
    ];
    for (const [body, status, error] of cases) expect(await mira.post('/prompts', body)).toMatchObject({ status, body: { error } });
    expect((await mira.post('/prompts', input({ extraTags: 'x'.repeat(300_000) }))).status).toBe(413);
    expect((await mira.get('/prompts/1%20OR%201=1')).status).toBe(404);
  });

  it('keep an archived part, but nobody can add it anew', async () => {
    const parts = { gesture: slugOf('B-06') };
    const { body } = await mira.post<SavedPrompt>('/prompts', input({ title: 'Old', parts }));
    await admin.post('/admin/content/archive', { slug: parts.gesture, archived: true });
    const path = `/prompts/${body.id}`;
    expect((await mira.get<SavedPrompt>(path)).body.parts).toEqual(parts);
    expect((await mira.put(path, input({ title: 'Renamed', parts }))).status).toBe(200);
    expect(await mira.post('/prompts', input({ parts }))).toMatchObject({ status: 422, body: { error: 'archived_part' } });
    const content = (await mira.get<Content>('/content')).body;
    expect(content.blocks.find((b) => b.slug === parts.gesture)).toMatchObject({ archived: true, payload: { tags: expect.any(String) } });
    // Once replaced, it can't come back.
    await mira.put(path, input({ parts: {} }));
    expect((await mira.put(path, input({ parts }))).status).toBe(422);
    await admin.post('/admin/content/archive', { slug: parts.gesture, archived: false });
    expect((await mira.put(path, input({ parts }))).status).toBe(200);
  });
});

it('keeps characters private, and saved prompts independent of them', async () => {
  const { body } = await mira.post('/characters', traits);
  await mira.post('/prompts', input({ title: 'Copy' }));
  expect((await mira.put(`/characters/${body.id}`, { ...traits, hair: 'red hair' })).body.hair).toBe('red hair');
  const copy = (await mira.get<SavedPrompt[]>('/prompts')).body.find((p) => p.title === 'Copy');
  expect(copy?.character.hair).toBe('silver hair');
  expect(body.tag).toBe('tsunade \\(naruto\\)');
  // A prompt saved before characters had a tag.
  await server.query("UPDATE saved_prompts SET `character` = JSON_REMOVE(`character`, '$.tag') WHERE title = 'Copy'");
  expect((await mira.get<SavedPrompt[]>('/prompts')).body.find((p) => p.title === 'Copy')?.character).toEqual({ ...traits, tag: '' });
  expect((await other.put(`/characters/${body.id}`, traits)).status).toBe(404);
  expect((await other.delete(`/characters/${body.id}`)).status).toBe(404);
  expect((await mira.delete(`/characters/${body.id}`)).status).toBe(204);
  expect((await mira.get('/characters')).body).toEqual([]);
});
