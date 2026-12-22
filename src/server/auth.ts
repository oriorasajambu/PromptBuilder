import { createHash, randomBytes } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AccountLink, Me } from '../shared/api';
import type { Config } from './config';
import { ApiError, type Env } from './context';
import type { Db, Tx } from './db';
import { authTokens, changed, insertedId, loginAttempts, sessions, users } from './schema';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SESSION_DAYS = 30;
const LINK_LIFETIME = { invite: 7 * DAY, reset: 60 * MINUTE };

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const fromNow = (ms: number) => new Date(Date.now() + ms);

// --- Passwords ---

/** Each hash needs 19 MiB, so only a few run at once and the rest wait in line. */
const MAX_HASHES = 2;
const MAX_WAITING = 30;
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_HASHES) {
    if (waiting.length >= MAX_WAITING) throw new ApiError(503, 'busy');
    // The finishing hash hands over its place, so `running` stays the same.
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else running += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/** Argon2id is the library's default algorithm. */
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
export const hashPassword = (password: string) => limited(() => hash(password, ARGON));

let decoy: Promise<string> | undefined;
/** Takes as long for an unknown account as for a known one, so the time tells nothing. */
export async function checkPassword(stored: string | null | undefined, password: string): Promise<boolean> {
  const against = stored ?? (await (decoy ??= hashPassword(newToken())));
  const correct = await limited(() => verify(against, password));
  return correct && !!stored;
}

// --- Sessions ---

const isSecure = (config: Config) => config.APP_URL.startsWith('https:');
const cookieName = (config: Config) => (isSecure(config) ? '__Host-session' : 'session');

export async function startSession(c: Context<Env>, tx: Tx, userId: number) {
  const token = newToken();
  const expiresAt = fromNow(SESSION_DAYS * DAY);
  await tx.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt });
  writeCookie(c, token, expiresAt);
}

function writeCookie(c: Context<Env>, token: string, expires: Date) {
  const config = c.get('config');
  setCookie(c, cookieName(config), token, { httpOnly: true, secure: isSecure(config), sameSite: 'Lax', path: '/', expires });
}

export async function endSession(c: Context<Env>) {
  const config = c.get('config');
  const token = getCookie(c, cookieName(config));
  if (token) await c.get('db').delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  deleteCookie(c, cookieName(config), { path: '/', secure: isSecure(config) });
}

/** Sessions of deactivated accounts are deleted, and also refused here. */
export async function findUser(c: Context<Env>): Promise<Me | null> {
  const token = getCookie(c, cookieName(c.get('config')));
  if (!token) return null;
  const db = c.get('db');
  const tokenHash = sha256(token);
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date()), isNull(users.deletedAt)));
  if (!row) return null;
  const { expiresAt, ...user } = row;
  if (expiresAt < fromNow((SESSION_DAYS / 2) * DAY)) {
    const extended = fromNow(SESSION_DAYS * DAY);
    await db.update(sessions).set({ expiresAt: extended }).where(eq(sessions.tokenHash, tokenHash));
    writeCookie(c, token, extended);
  }
  c.set('user', user);
  c.set('sessionHash', tokenHash);
  return user;
}

export const signedIn: MiddlewareHandler<Env> = async (c, next) => {
  if (!(await findUser(c))) throw new ApiError(401, 'signed_out');
  await next();
};
/** Use after `signedIn`. */
export const adminOnly: MiddlewareHandler<Env> = async (c, next) => {
  if (c.get('user').role !== 'admin') throw new ApiError(403, 'forbidden');
  await next();
};

// --- Invite and reset links ---

/** Creates a link that works once. Earlier links of the account stop working. */
export async function createLink(tx: Tx, config: Config, user: { id: number; passwordHash: string | null }): Promise<Omit<AccountLink, 'emailed'>> {
  const purpose = user.passwordHash ? 'reset' : 'invite';
  const token = newToken();
  const expiresAt = fromNow(LINK_LIFETIME[purpose]);
  await tx.delete(authTokens).where(eq(authTokens.userId, user.id));
  await tx.insert(authTokens).values({ userId: user.id, purpose, tokenHash: sha256(token), expiresAt });
  // After the # the token never reaches a server log. It is used up only when the form is sent.
  const page = purpose === 'invite' ? 'accept-invite' : 'reset-password';
  return { url: `${config.APP_URL}/${page}#token=${token}`, purpose, expiresAt: expiresAt.toISOString() };
}

export async function findLink(db: Db, token: string) {
  const [row] = await db
    .select({ id: authTokens.id, purpose: authTokens.purpose, expiresAt: authTokens.expiresAt, userId: users.id, email: users.email })
    .from(authTokens)
    .innerJoin(users, eq(users.id, authTokens.userId))
    .where(
      and(
        eq(authTokens.tokenHash, sha256(token)),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
        isNull(users.deletedAt),
      ),
    );
  if (!row) throw new ApiError(410, 'link_expired');
  return row;
}

/** Marks the link as used. Of two requests at the same moment, only one succeeds. */
export async function useLink(tx: Tx, id: number) {
  const result = await tx.update(authTokens).set({ usedAt: new Date() }).where(and(eq(authTokens.id, id), isNull(authTokens.usedAt)));
  if (changed(result) !== 1) throw new ApiError(410, 'link_expired');
}

// --- Limits on guessing ---

const WINDOW = 15 * MINUTE;
const LIMITS = { pair: 10, address: 60, email: 100 };

const PROXY_HEADERS = ['cf-connecting-ip', 'x-real-ip', 'x-forwarded-for'];
let hasHinted = false;
/** Tells once if the limits below can't tell visitors apart. Shows header names only, never addresses. */
function hint(c: Context<Env>, configured: string | undefined) {
  if (hasHinted) return;
  const present = PROXY_HEADERS.filter((name) => c.req.header(name));
  if (configured ? c.req.header(configured) : !present.length) return;
  hasHinted = true;
  const found = present.join(', ') || 'none of the usual ones';
  console.warn(
    configured
      ? `CLIENT_IP_HEADER is "${configured}", but requests do not carry it. Found: ${found}.`
      : `The app is behind a proxy, so all visitors look the same. Set CLIENT_IP_HEADER. Found: ${found}.`,
  );
}

export function clientAddress(c: Context<Env>): string {
  const header = c.get('config').CLIENT_IP_HEADER;
  hint(c, header);
  if (header) return c.req.header(header) ?? 'unknown';
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown'; // No network connection, as in tests.
  }
}

/**
 * Counts this attempt before the password is checked, so parallel guesses can't slip through.
 * The limit for one person at one address is strict. The limit for an email address alone is loose,
 * otherwise anyone could lock somebody out.
 */
export async function countAttempt(c: Context<Env>, action: string, email: string) {
  const db = c.get('db');
  const address = clientAddress(c);
  const keys = {
    pair: sha256(`${action}|${email}|${address}`),
    address: sha256(`${action}|${address}`),
    email: sha256(`${action}|${email}`),
  };
  const now = new Date();
  const windowStart = new Date(now.getTime() - WINDOW);
  const expired = sql`${loginAttempts.windowStartedAt} <= ${windowStart}`;
  for (const kind of ['pair', 'address', 'email'] as const) {
    const result = await db
      .insert(loginAttempts)
      .values({ key: keys[kind], attempts: 1, windowStartedAt: now })
      // `attempts` is set first, while the old window is still there to compare with.
      // LAST_INSERT_ID hands back the number this very request reached, whatever others do meanwhile.
      .onDuplicateKeyUpdate({
        set: {
          attempts: sql`LAST_INSERT_ID(IF(${expired}, 1, ${loginAttempts.attempts} + 1))`,
          windowStartedAt: sql`IF(${expired}, ${now}, ${loginAttempts.windowStartedAt})`,
          updatedAt: now,
        },
      });
    if (insertedId(result) > LIMITS[kind]) throw new ApiError(429, 'too_many_attempts');
  }
  return { clear: () => db.delete(loginAttempts).where(eq(loginAttempts.key, keys.pair)) };
}

export async function deleteExpired(db: Db) {
  const now = new Date();
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db.delete(authTokens).where(lt(authTokens.expiresAt, now));
  await db.delete(loginAttempts).where(lt(loginAttempts.windowStartedAt, new Date(now.getTime() - WINDOW)));
}

// --- Admins ---

/** Locks and returns the admins who can sign in. Call inside a transaction before removing one. */
export async function lockAdmins(tx: Tx): Promise<number[]> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'admin'), isNull(users.deletedAt), sql`${users.passwordHash} IS NOT NULL`))
    .for('update');
  return rows.map((r) => r.id);
}

/** Without any admin, nobody could create accounts. Returns a link for the first one. */
export async function bootstrapAdmin(db: Db, config: Config): Promise<string | null> {
  const email = config.BOOTSTRAP_ADMIN_EMAIL;
  if (!email) return null;
  return db.transaction(async (tx) => {
    if ((await lockAdmins(tx)).length) return null;
    await tx
      .insert(users)
      .values({ email, name: 'Admin', role: 'admin' })
      .onDuplicateKeyUpdate({ set: { role: 'admin', deletedAt: null, updatedAt: new Date() } });
    const [user] = await tx.select().from(users).where(eq(users.email, email));
    return user ? (await createLink(tx, config, user)).url : null;
  });
}
