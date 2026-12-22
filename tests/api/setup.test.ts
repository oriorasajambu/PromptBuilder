import { afterAll, expect, it } from 'vitest';
import { bootstrapAdmin } from '../../src/server/auth';
import { insertMissing, setUpDatabase } from '../../src/server/setup';
import { dropEverything, startServer, type TestServer } from '../support/api';
import { seed } from '../support/seed';

let server: TestServer;
afterAll(() => server.stop());

it('lets two servers start at the same moment on an empty database', async () => {
  const [a, b] = [await dropEverything(), await dropEverything()];
  await Promise.all([setUpDatabase(a), setUpDatabase(b)]);
  const [rows] = await a.pool.query('SELECT (SELECT COUNT(*) FROM blocks) AS b, (SELECT COUNT(*) FROM content_groups) AS g, (SELECT COUNT(*) FROM images) AS i');
  expect(rows).toEqual([{ b: 325, g: 81, i: 126 }]);
  await Promise.all([a.pool.end(), b.pool.end()]);
});

it('runs on the MariaDB version used in production, and is healthy', async () => {
  server = await startServer({ BOOTSTRAP_ADMIN_EMAIL: 'first@example.com' });
  expect((await server.query('SELECT VERSION() AS v'))[0]!.v).toMatch(/^11\.4\..*MariaDB/);
  expect((await server.visitor().get('/health')).status).toBe(200);
});

it('keeps edits, archived parts and image assignments when content is added again', async () => {
  const slug = seed.blocks[0]!.slug;
  await server.query(`UPDATE blocks SET title = 'Edited', deleted_at = NOW(3) WHERE slug = '${slug}'`);
  await server.query(`UPDATE images SET block_id = NULL WHERE path = '${seed.images[0]!.id}'`);
  const extra = { ...seed.blocks.find((b) => b.kind === 'pose')!, slug: 'pose/new', code: 'A-15' } as (typeof seed.blocks)[number];
  await insertMissing(server.db, { ...seed, blocks: [...seed.blocks, extra] });
  expect(await server.query(`SELECT title, deleted_at IS NOT NULL AS gone FROM blocks WHERE slug = '${slug}'`)).toEqual([{ title: 'Edited', gone: 1 }]);
  expect(await server.query(`SELECT block_id FROM images WHERE path = '${seed.images[0]!.id}'`)).toEqual([{ block_id: null }]);
  expect(await server.query('SELECT COUNT(*) AS n FROM blocks')).toEqual([{ n: 326 }]);
});

it('stores times in UTC', async () => {
  const [row] = await server.query('SELECT ABS(TIMESTAMPDIFF(SECOND, created_at, UTC_TIMESTAMP())) AS off FROM blocks LIMIT 1');
  expect(Number(row!.off)).toBeLessThan(120);
});

it('offers an admin link only while nobody can administer', async () => {
  const link = (await bootstrapAdmin(server.db, server.config))!;
  expect(link).toMatch(/^http:\/\/localhost:5173\/accept-invite#token=.{43}$/);
  const person = server.visitor();
  const reply = await person.post('/auth/set-password', { token: link.split('=')[1], password: 'a long password' });
  expect(reply).toMatchObject({ status: 200, body: { email: 'first@example.com', role: 'admin' } });
  expect(await bootstrapAdmin(server.db, server.config)).toBeNull();
});
