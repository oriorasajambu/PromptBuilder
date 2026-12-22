/** Gives the browser tests a fresh database with two accounts. Runs before their server starts. */
import { hashPassword } from '../../src/server/auth';
import { users } from '../../src/server/schema';
import { setUpDatabase } from '../../src/server/setup';
import { dropEverything } from './api';
import { ACCOUNTS, PASSWORD } from './accounts';

const database = await dropEverything(process.env.DATABASE_URL);
await setUpDatabase(database);
for (const account of Object.values(ACCOUNTS)) await database.db.insert(users).values({ ...account, passwordHash: await hashPassword(PASSWORD) });
await database.pool.end();
