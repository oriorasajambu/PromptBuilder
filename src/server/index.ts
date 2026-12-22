import { constants, existsSync } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { bootstrapAdmin, deleteExpired } from './auth';
import { loadConfig } from './config';
import { createDb, pingDb } from './db';
import { createMailer } from './mail';
import { setUpDatabase } from './setup';

const config = loadConfig(process.env);
const database = createDb(config.DATABASE_URL);
const webRoot = './dist/client';

// Fail now rather than at the first upload.
await mkdir(config.UPLOAD_DIR, { recursive: true });
await access(config.UPLOAD_DIR, constants.W_OK);
await setUpDatabase(database);
await deleteExpired(database.db);
const inviteUrl = await bootstrapAdmin(database.db, config);
if (inviteUrl) console.log(`\nNo admin can sign in yet. Create the password for ${config.BOOTSTRAP_ADMIN_EMAIL} here:\n${inviteUrl}\n`);

const app = createApp({
  db: database.db,
  config,
  mailer: createMailer(config),
  pingDatabase: () => pingDb(database),
  ...(existsSync(`${webRoot}/index.html`) ? { webRoot } : {}),
});

const server = serve({ fetch: app.fetch, port: config.PORT }, ({ port }) => {
  console.log(`PromptBuilder is listening on port ${port}`);
});

function stop() {
  server.close(() => {
    void database.pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
