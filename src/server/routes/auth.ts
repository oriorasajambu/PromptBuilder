import { and, eq, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  type AuthOptions,
  changePasswordInput,
  forgotInput,
  type LinkInfo,
  linkInput,
  setPasswordInput,
  signInInput,
  updateMeInput,
} from '../../shared/api';
import {
  checkPassword,
  countAttempt,
  createLink,
  endSession,
  findLink,
  findUser,
  hashPassword,
  signedIn,
  startSession,
  useLink,
} from '../auth';
import { ApiError, type Env, readJson } from '../context';
import { linkMail } from '../mail';
import { authTokens, sessions, users } from '../schema';

export const authRoutes = new Hono<Env>()
  .get('/options', (c) => c.json<AuthOptions>({ emailEnabled: c.get('mailer').enabled }))

  .get('/me', async (c) => c.json(await findUser(c)))

  .post('/sign-in', async (c) => {
    const { email, password } = await readJson(c, signInInput);
    const attempt = await countAttempt(c, 'sign-in', email);
    const db = c.get('db');
    const [user] = await db.select().from(users).where(and(eq(users.email, email), isNull(users.deletedAt)));
    if (!(await checkPassword(user?.passwordHash, password)) || !user) throw new ApiError(401, 'wrong_credentials');
    await attempt.clear();
    await endSession(c);
    await startSession(c, db, user.id);
    await db.update(users).set({ lastSignInAt: new Date(), updatedAt: user.updatedAt }).where(eq(users.id, user.id));
    return c.json({ id: user.id, email: user.email, name: user.name, role: user.role });
  })

  .post('/sign-out', async (c) => {
    await endSession(c);
    return c.body(null, 204);
  })

  .post('/forgot-password', async (c) => {
    const { email } = await readJson(c, forgotInput);
    await countAttempt(c, 'forgot', email);
    const { db, config, mailer } = c.var;
    // Runs on its own: neither the answer nor its timing shows whether the account exists.
    if (mailer.enabled)
      void (async () => {
        const [user] = await db.select().from(users).where(and(eq(users.email, email), isNull(users.deletedAt)));
        if (!user) return;
        const link = await db.transaction((tx) => createLink(tx, config, user));
        await mailer.send(linkMail(user.email, link.purpose, link.url));
      })().catch((error: unknown) => console.error('Password reset failed:', error));
    return c.body(null, 204);
  })

  .post('/link', async (c) => {
    const link = await findLink(c.get('db'), (await readJson(c, linkInput)).token);
    return c.json<LinkInfo>({ purpose: link.purpose, email: link.email, expiresAt: link.expiresAt.toISOString() });
  })

  .post('/set-password', async (c) => {
    const { token, password } = await readJson(c, setPasswordInput);
    const link = await findLink(c.get('db'), token);
    const passwordHash = await hashPassword(password);
    const user = await c.get('db').transaction(async (tx) => {
      await useLink(tx, link.id);
      await tx.update(users).set({ passwordHash, lastSignInAt: new Date() }).where(eq(users.id, link.userId));
      await tx.delete(sessions).where(eq(sessions.userId, link.userId));
      await startSession(c, tx, link.userId);
      const [row] = await tx
        .select({ id: users.id, email: users.email, name: users.name, role: users.role })
        .from(users)
        .where(eq(users.id, link.userId));
      return row!;
    });
    return c.json(user);
  })

  .post('/change-password', signedIn, async (c) => {
    const { current, password } = await readJson(c, changePasswordInput);
    const { id, email } = c.get('user');
    const attempt = await countAttempt(c, 'change-password', email);
    const db = c.get('db');
    const [user] = await db.select().from(users).where(eq(users.id, id));
    if (!(await checkPassword(user?.passwordHash, current))) throw new ApiError(403, 'wrong_password');
    const passwordHash = await hashPassword(password);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, id));
      await tx.delete(sessions).where(and(eq(sessions.userId, id), ne(sessions.tokenHash, c.get('sessionHash'))));
      await tx.delete(authTokens).where(eq(authTokens.userId, id));
    });
    await attempt.clear();
    return c.body(null, 204);
  })

  .patch('/me', signedIn, async (c) => {
    const { name } = await readJson(c, updateMeInput);
    await c.get('db').update(users).set({ name }).where(eq(users.id, c.get('user').id));
    return c.json({ ...c.get('user'), name });
  });
