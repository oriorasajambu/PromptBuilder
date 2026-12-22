/**
 * Sends a real invite email over SMTP and waits until it arrives at testmail.app, which only receives.
 * Usage: npm run test:mail   (needs SMTP_* and TESTMAIL_* settings, see .env.example)
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { loadConfig } from '../src/server/config';
import { createMailer, linkMail } from '../src/server/mail';

const { TESTMAIL_API_KEY: apiKey, TESTMAIL_NAMESPACE: namespace } = z
  .object({ TESTMAIL_API_KEY: z.string().min(1), TESTMAIL_NAMESPACE: z.string().regex(/^[a-z0-9]+$/) })
  .parse(process.env);
const mailer = createMailer(loadConfig({ DATABASE_URL: 'mysql://unused@localhost/unused', APP_URL: 'http://localhost', ...process.env }));
if (!mailer.enabled) throw new Error('Set SMTP_HOST and SMTP_FROM first');

const tag = `invite${randomBytes(6).toString('hex')}`;
const link = `https://example.com/accept-invite#token=${randomBytes(32).toString('base64url')}`;
const startedAt = Date.now();
if (!(await mailer.send(linkMail(`${namespace}.${tag}@inbox.testmail.app`, 'invite', link)))) throw new Error('The mail server refused the email');
console.log('Sent. Waiting for it to arrive…');

const replySchema = z.object({ result: z.string(), emails: z.array(z.object({ subject: z.string(), text: z.string() })) });
// `livequery` keeps the request open until an email arrives. After a minute it redirects to itself.
const query = new URLSearchParams({ apikey: apiKey, namespace, tag, livequery: 'true', timestamp_from: String(startedAt - 60_000) });
const response = await fetch(`https://api.testmail.app/api/json?${query}`, { signal: AbortSignal.timeout(180_000) }).catch(() => {
  // The original error could show the address, which holds the key.
  throw new Error('The email did not arrive within 3 minutes, or testmail.app could not be reached');
});
if (!response.ok) throw new Error(`testmail.app answered with status ${response.status}`);
const [email] = replySchema.parse(await response.json()).emails;
if (!email?.text.replace(/\s+/g, '').includes(link)) throw new Error('The email arrived, but its link is damaged');
console.log(`Arrived after ${Math.round((Date.now() - startedAt) / 1000)} seconds: "${email.subject}". The link is intact.`);
