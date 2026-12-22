import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import * as schema from './schema';

export function createDb(url: string) {
  const pool = mysql.createPool({
    uri: url.replace(/^mariadb:/, 'mysql:'),
    connectionLimit: 5,
    connectTimeout: 5000,
    charset: 'utf8mb4_unicode_ci',
    timezone: 'Z',
  });
  return { pool, db: drizzle({ client: pool, schema, mode: 'default' }) };
}
export type Database = ReturnType<typeof createDb>;
export type Db = Database['db'];
/** The database itself or a running transaction. */
export type Tx = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

export async function pingDb({ pool }: Database): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export const isDuplicate = (error: unknown): boolean => {
  for (let e = error; e instanceof Error; e = e.cause) if ('code' in e && e.code === 'ER_DUP_ENTRY') return true;
  return false;
};
