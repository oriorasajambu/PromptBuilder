import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import type { RowDataPacket } from 'mysql2';
import { createApp } from '../../src/server/app';
import { loadConfig } from '../../src/server/config';
import { createDb, pingDb } from '../../src/server/db';
import { PASSWORD } from './accounts';
import type { Mail } from '../../src/server/mail';
import { users } from '../../src/server/schema';
import { setUpDatabase } from '../../src/server/setup';

const url = process.env.TEST_DATABASE_URL ?? 'mysql://promptbuilder:promptbuilder@127.0.0.1:3307/promptbuilder_test';
export const ORIGIN = 'http://localhost:5173';
export { PASSWORD };

/** Empties the test database completely. */
export async function dropEverything(target = url) {
  const database = createDb(target);
  const name = new URL(target).pathname.slice(1);
  // These tests delete all tables, so they never run against another database.
  if (!name.endsWith('_test')) throw new Error(`Refusing to empty "${name}": its name does not end in _test`);
  const connection = await database.pool.getConnection();
  const [tables] = await connection.query<RowDataPacket[]>('SELECT table_name AS name, table_type = "VIEW" AS isView FROM information_schema.tables WHERE table_schema = DATABASE()');
  await connection.query('SET FOREIGN_KEY_CHECKS = 0');
  for (const table of tables) await connection.query(table.isView ? 'DROP VIEW ??' : 'DROP TABLE ??', [table.name]);
  await connection.query('SET FOREIGN_KEY_CHECKS = 1');
  connection.release();
  return database;
}

export interface Reply<T> {
  status: number;
  body: T;
  headers: Headers;
}

/** A browser as the server sees it: keeps cookies and names its origin. */
export class Visitor {
  cookie = '';
  constructor(
    private readonly app: ReturnType<typeof createApp>,
    private readonly address = '203.0.113.1',
  ) {}

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async send<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
    const isBinary = body instanceof Uint8Array;
    const response = await this.app.request(`/api${path}`, {
      method,
      headers: {
        ...(method === 'GET' ? {} : { origin: ORIGIN }),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        'x-test-address': this.address,
        ...headers,
      },
      ...(body === undefined ? {} : { body: isBinary ? new Uint8Array(body) : JSON.stringify(body) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      this.cookie = /Max-Age=0/i.test(cookie) ? '' : pair;
    }
    const text = await response.text();
    const isJson = response.headers.get('content-type')?.includes('json');
    return { status: response.status, body: (isJson ? JSON.parse(text) : text) as T, headers: response.headers };
  }
  /* eslint-disable @typescript-eslint/no-explicit-any */
  get = <T = any>(path: string) => this.send<T>('GET', path);
  post = <T = any>(path: string, body?: unknown) => this.send<T>('POST', path, body);
  put = <T = any>(path: string, body?: unknown) => this.send<T>('PUT', path, body);
  delete = <T = any>(path: string, body?: unknown) => this.send<T>('DELETE', path, body);
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

export const tokenOf = (link: string) => link.split('#token=')[1]!;

export async function startServer(env: Record<string, string> = {}) {
  const database = await dropEverything();
  await setUpDatabase(database);
  const uploads = await mkdtemp(path.join(tmpdir(), 'promptbuilder-'));
  const config = loadConfig({ DATABASE_URL: url, APP_URL: ORIGIN, UPLOAD_DIR: uploads, CLIENT_IP_HEADER: 'x-test-address', ...env });
  const mails: Mail[] = [];
  const mailer = {
    enabled: true,
    send: async (mail: Mail) => {
      mails.push(mail);
      return true;
    },
  };
  const app = createApp({ db: database.db, config, mailer, pingDatabase: () => pingDb(database) });
  const visitor = (address?: string) => new Visitor(app, address);

  /** Adds an account directly, with a password, and signs in. */
  async function member(name: string, role: 'user' | 'admin' = 'user') {
    const { hashPassword } = await import('../../src/server/auth');
    const email = `${name}@example.com`;
    await database.db.insert(users).values({ email, name, role, passwordHash: await hashPassword(PASSWORD) });
    const person = visitor();
    const reply = await person.post<{ id: number }>('/auth/sign-in', { email, password: PASSWORD });
    if (reply.status !== 200) throw new Error(`Could not sign in ${email}: ${reply.status}`);
    return Object.assign(person, { id: reply.body.id, email });
  }

  return {
    app,
    config,
    database,
    db: database.db,
    mails,
    member,
    visitor,
    uploads,
    query: async (statement: string) => (await database.db.execute(sql.raw(statement)))[0] as unknown as Record<string, unknown>[],
    async stop() {
      await database.pool.end();
      await rm(uploads, { recursive: true, force: true });
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof startServer>>;
