import type { Context, MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import type { ApiErrorCode, Me } from '../shared/api';
import type { Config } from './config';
import type { Db } from './db';
import type { Mailer } from './mail';

export interface Services {
  db: Db;
  config: Config;
  mailer: Mailer;
}
export interface Env {
  Variables: Services & { user: Me; sessionHash: string };
}

/** An error the website knows how to explain. */
export class ApiError extends HTTPException {
  constructor(status: ContentfulStatusCode, code: ApiErrorCode, message?: string) {
    super(status, { message: code, res: Response.json({ error: code, ...(message ? { message } : {}) }, { status }) });
  }
}
export const notFound = () => new ApiError(404, 'not_found');

export async function readJson<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const body: unknown = await c.req.json().catch(() => undefined);
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ApiError(400, 'invalid_input', issue && `${issue.path.join('.')}: ${issue.message}`);
  }
  return result.data;
}

export function readId(c: Context): number {
  const value = c.req.param('id') ?? '';
  if (!/^[1-9]\d{0,9}$/.test(value)) throw notFound();
  return Number(value);
}

/**
 * Refuses changes requested by other websites. Browsers always name the origin of such requests,
 * and a page can't fake it.
 */
export const sameOrigin: MiddlewareHandler<Env> = async (c, next) => {
  if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== c.get('config').APP_URL)
    throw new ApiError(403, 'forbidden');
  await next();
};
