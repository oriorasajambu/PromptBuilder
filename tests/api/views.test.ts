import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { bootstrapAdmin } from '../../src/server/auth';
import { createViews, VIEW_NAMES } from '../../src/server/views';
import { startServer, type TestServer, tokenOf, type Visitor } from '../support/api';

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

it('runs every query in the guides', async () => {
  const guides = ['docs/deploy.md', 'docs/database.md'].map((file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).join('\n');
  const queries = [...guides.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]!.trim());
  expect(queries.length).toBeGreaterThan(20);
  // Changes are tried out in a transaction that is taken back.
  const connection = await server.database.pool.getConnection();
  try {
    await connection.beginTransaction();
    for (const query of queries) await expect(connection.query(query), query).resolves.toBeDefined();
  } finally {
    await connection.rollback();
    connection.release();
  }
  const run = (start: string) => server.query(queries.find((q) => q.startsWith(start))!);
  expect(await run('SELECT table_name FROM information_schema.views')).toHaveLength(6);
  expect(await run('SELECT id, FROM_UNIXTIME')).toHaveLength(readdirSync('drizzle').filter((file) => file.endsWith('.sql')).length);
  expect(await run('SELECT group_title, title FROM audit_content')).toEqual([{ group_title: 'Arcade', title: 'Night — Neon & Retro' }]);
});

it('lets the only admin back in after the emergency query', async () => {
  const config = { ...server.config, BOOTSTRAP_ADMIN_EMAIL: 'boss@example.com' };
  expect(await bootstrapAdmin(server.db, config)).toBeNull();
  await server.query("UPDATE users SET password_hash = NULL WHERE email = 'boss@example.com'");
  const link = (await bootstrapAdmin(server.db, config))!;
  const person = server.visitor();
  const reply = await person.post('/auth/set-password', { token: tokenOf(link), password: 'a brand new password' });
  expect(reply).toMatchObject({ status: 200, body: { email: 'boss@example.com', role: 'admin' } });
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
