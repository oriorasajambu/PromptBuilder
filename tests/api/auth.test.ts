import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/server/config';
import { createMailer } from '../../src/server/mail';
import { ORIGIN, PASSWORD, startServer, type TestServer, tokenOf, type Visitor } from '../support/api';

let server: TestServer;
let admin: Visitor & { id: number };
beforeAll(async () => {
  server = await startServer();
  admin = await server.member('boss', 'admin');
});
afterAll(() => server.stop());

const signIn = (person: Visitor, email: string, password = PASSWORD) => person.post('/auth/sign-in', { email, password });

describe('invite', () => {
  it('goes from admin to a signed-in member, once', async () => {
    const created = await admin.post('/admin/users', { email: ' New@Example.com', name: 'New', role: 'user' });
    expect(created).toMatchObject({ status: 201, body: { user: { email: 'new@example.com', status: 'invited' }, link: { purpose: 'invite', emailed: true } } });
    const url = created.body.link.url as string;
    expect(server.mails.at(-1)).toMatchObject({ to: 'new@example.com', text: expect.stringContaining(url) });

    const person = server.visitor();
    const token = tokenOf(url);
    expect(await signIn(person, 'new@example.com', '')).toMatchObject({ status: 401, body: { error: 'wrong_credentials' } });
    // Looking at the link, as mail scanners do, does not use it up.
    for (let i = 0; i < 2; i += 1) expect((await person.post('/auth/link', { token })).body).toMatchObject({ purpose: 'invite', email: 'new@example.com' });
    expect((await person.post('/auth/set-password', { token, password: 'too short' })).status).toBe(400);

    const both = await Promise.all([server.visitor(), person].map((p) => p.post('/auth/set-password', { token, password: PASSWORD })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 410]);
    const other = server.visitor();
    expect((await signIn(other, 'NEW@example.com')).status).toBe(200);
    expect((await other.get('/auth/me')).body).toMatchObject({ email: 'new@example.com', role: 'user' });
  });

  it('stops working when a newer link is made, or in time', async () => {
    const { body } = await admin.post('/admin/users', { email: 'late@example.com', name: 'Late', role: 'user' });
    const renewed = await admin.post(`/admin/users/${body.user.id}/link`);
    const person = server.visitor();
    expect((await person.post('/auth/link', { token: tokenOf(body.link.url) })).status).toBe(410);
    expect((await person.post('/auth/link', { token: tokenOf(renewed.body.url) })).status).toBe(200);
    await server.query(`UPDATE auth_tokens SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND WHERE user_id = ${body.user.id}`);
    expect(await person.post('/auth/set-password', { token: tokenOf(renewed.body.url), password: PASSWORD })).toMatchObject({
      status: 410,
      body: { error: 'link_expired' },
    });
  });
});

describe('sessions', () => {
  it('end on sign-out, and the old cookie stays useless', async () => {
    const person = await server.member('leaver');
    const cookie = person.cookie;
    expect((await person.post('/auth/sign-out')).status).toBe(204);
    expect(person.cookie).toBe('');
    person.cookie = cookie;
    expect((await person.get('/auth/me')).body).toBeNull();
    expect((await person.get('/prompts')).status).toBe(401);
  });

  it('are stored as hashes, in a protected cookie', async () => {
    const person = await server.member('cookie');
    const reply = await signIn(person, 'cookie@example.com');
    expect(reply.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/i);
    const rows = await server.query('SELECT token_hash FROM sessions');
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash as string))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(person.cookie.split('=')[1]);
  });

  it('use a secure host cookie on https', async () => {
    const { createApp } = await import('../../src/server/app');
    const secure = createApp({ ...server, config: { ...server.config, APP_URL: 'https://example.com' }, mailer: createMailer(server.config), pingDatabase: async () => true });
    const res = await secure.request('/api/auth/sign-in', {
      method: 'POST',
      headers: { origin: 'https://example.com' },
      body: JSON.stringify({ email: 'cookie@example.com', password: PASSWORD }),
    });
    expect(res.headers.get('set-cookie')).toMatch(/^__Host-session=.*Path=\/.*Secure/i);
  });

  it('end everywhere else when the password changes', async () => {
    const here = await server.member('mover');
    const there = server.visitor();
    await signIn(there, 'mover@example.com');
    expect(await here.post('/auth/change-password', { current: 'wrong', password: 'another long one' })).toMatchObject({ status: 403, body: { error: 'wrong_password' } });
    expect((await here.post('/auth/change-password', { current: PASSWORD, password: 'another long one' })).status).toBe(204);
    expect((await here.get('/auth/me')).body).toMatchObject({ email: 'mover@example.com' });
    expect((await there.get('/auth/me')).body).toBeNull();
    expect((await signIn(there, 'mover@example.com')).status).toBe(401);
  });

  it('are extended while in use, and end when they expire', async () => {
    const person = await server.member('regular');
    await server.query(`UPDATE sessions SET expires_at = UTC_TIMESTAMP(3) + INTERVAL 5 DAY WHERE user_id = ${person.id}`);
    expect((await person.get('/auth/me')).headers.get('set-cookie')).toBeTruthy();
    const [row] = await server.query(`SELECT TIMESTAMPDIFF(DAY, UTC_TIMESTAMP(3), expires_at) AS days FROM sessions WHERE user_id = ${person.id}`);
    expect(Number(row!.days)).toBeGreaterThan(28);
    await server.query(`UPDATE sessions SET expires_at = UTC_TIMESTAMP(3) WHERE user_id = ${person.id}`);
    expect((await person.get('/auth/me')).body).toBeNull();
  });
});

describe('forgotten password', () => {
  it('answers the same for known and unknown addresses, and mails only the known one', async () => {
    await server.member('forgetful');
    const before = server.mails.length;
    const person = server.visitor();
    const known = await person.post('/auth/forgot-password', { email: 'forgetful@example.com' });
    const unknown = await person.post('/auth/forgot-password', { email: 'nobody@example.com' });
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    await expect.poll(() => server.mails.length).toBe(before + 1);
    const token = tokenOf(server.mails.at(-1)!.text.match(/https?:\S+/)![0]);
    expect((await person.post('/auth/set-password', { token, password: 'my new password' })).status).toBe(200);
    expect((await signIn(server.visitor(), 'forgetful@example.com')).status).toBe(401);
  });
});

describe('guessing', () => {
  it('stops after 10 tries, also when sent at once, without locking the owner out', async () => {
    await server.member('target');
    const attacker = server.visitor('198.51.100.7');
    const replies = await Promise.all(Array.from({ length: 14 }, () => signIn(attacker, 'target@example.com', 'guess')));
    expect(replies.filter((r) => r.status === 401)).toHaveLength(10);
    expect(replies.filter((r) => r.status === 429)).toHaveLength(4);
    expect((await signIn(attacker, 'target@example.com')).status).toBe(429);
    expect((await signIn(server.visitor('192.0.2.1'), 'target@example.com')).status).toBe(200);

    await server.query('UPDATE login_attempts SET window_started_at = UTC_TIMESTAMP(3) - INTERVAL 16 MINUTE');
    expect((await signIn(attacker, 'target@example.com')).status).toBe(200);
  });
});

it('sends real mail over SMTP, and survives a mail server that is down', async () => {
  let received = '';
  const smtp = createServer((socket) => {
    let inData = false;
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString();
      received += text;
      if (inData) {
        if (text.endsWith('\r\n.\r\n')) {
          inData = false;
          socket.write('250 ok\r\n');
        }
      } else if (/^DATA/i.test(text)) {
        inData = true;
        socket.write('354 go\r\n');
      } else if (/^QUIT/i.test(text)) socket.end('221 bye\r\n');
      else socket.write('250 ok\r\n');
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  const port = (smtp.address() as AddressInfo).port;
  const mailer = createMailer(
    loadConfig({ DATABASE_URL: 'mysql://x@y/z', APP_URL: ORIGIN, SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), SMTP_FROM: 'PromptBuilder <no-reply@example.com>' }),
  );
  const mail = { to: 'someone@example.com', subject: 'Hello', text: 'Body text' };
  expect(await mailer.send(mail)).toBe(true);
  expect(received).toMatch(/RCPT TO:<someone@example\.com>[\s\S]*Subject: Hello[\s\S]*Body text/);
  await new Promise((resolve) => smtp.close(resolve));
  expect(await mailer.send(mail)).toBe(false);
});
