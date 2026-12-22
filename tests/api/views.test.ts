import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createViews, VIEW_NAMES } from '../../src/server/views';
import { startServer, type TestServer, type Visitor } from '../support/api';

let server: TestServer;
let admin: Visitor;
beforeAll(async () => {
  server = await startServer();
  admin = await server.member('boss', 'admin');
  const mira = await server.member('mira');
  const character = { name: 'Tsunade', tag: 'tsunade \\(naruto\\)', gender: 'female', hair: '', eyes: '', extraTags: '' };
  await mira.post('/characters', character);
  await mira.post('/prompts', {
    title: 'Rooftop',
    parts: { shot: 'shot/02-heroic-villain-angle', background: 'background/school-rooftop/daytime-breezy' },
    character,
    extraTags: '',
    negativePrompt: 'lowres',
    mode: 'auto',
    customText: null,
  });
  await admin.post('/admin/users', { email: 'new@example.com', name: 'New', role: 'user' });
});
afterAll(() => server.stop());

it('shows data with names instead of ids', async () => {
  const [prompt] = await server.query('SELECT * FROM audit_saved_prompts');
  expect(prompt).toMatchObject({
    user_email: 'mira@example.com',
    title: 'Rooftop',
    shot: 'Heroic Villain Angle',
    pose: null,
    background: 'School Rooftop, Daytime — Breezy',
    character_tag: 'tsunade \\(naruto\\)',
    has_archived_part: 0,
  });
  expect(prompt!.positive_prompt).toContain('BREAK');
  const people = await server.query('SELECT email, status, open_sessions, characters, saved_prompts, open_link_until IS NOT NULL AS has_link FROM audit_users ORDER BY email');
  expect(people).toEqual([
    { email: 'boss@example.com', status: 'active', open_sessions: 1, characters: 0, saved_prompts: 0, has_link: 0 },
    { email: 'mira@example.com', status: 'active', open_sessions: 1, characters: 1, saved_prompts: 1, has_link: 0 },
    { email: 'new@example.com', status: 'invited', open_sessions: 0, characters: 0, saved_prompts: 0, has_link: 1 },
  ]);
  expect(await server.query("SELECT code, used_by_prompts, is_archived FROM audit_content WHERE title = 'Heroic Villain Angle'")).toEqual([
    { code: 'S-02', used_by_prompts: 1, is_archived: 0 },
  ]);
  expect(await server.query('SELECT COUNT(*) AS all_images, SUM(background IS NULL) + 0 AS spare FROM audit_images')).toMatchObject([{ all_images: 126 }]);
  expect(await server.query('SELECT COUNT(*) AS n FROM audit_sessions WHERE is_open')).toEqual([{ n: 2 }]);
});

it('never shows secrets', async () => {
  const columns = await server.query("SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name LIKE 'audit%'");
  expect(new Set(columns.map((x) => x.t))).toEqual(new Set(VIEW_NAMES));
  expect(columns.filter((x) => /hash|token|password/.test(x.c as string))).toEqual([]);
  for (const view of VIEW_NAMES) expect(JSON.stringify(await server.query(`SELECT * FROM ${view}`))).not.toMatch(/\$argon2|[0-9a-f]{64}/);
});

it('does not stop the app when views are not allowed', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const refusing = { query: () => Promise.reject(new Error('CREATE VIEW command denied')) };
  await createViews(refusing as never);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
