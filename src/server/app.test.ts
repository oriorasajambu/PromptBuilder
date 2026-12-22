import { describe, expect, it } from 'vitest';
import { APP_HEADER, APP_HEADER_VALUE } from '../shared/constants';
import { createApp } from './app';
import { loadConfig } from './config';
import { createMailer } from './mail';

const config = loadConfig({ DATABASE_URL: 'mysql://u:p@db/app', APP_URL: 'https://example.com/path' });
const app = (pingDatabase: () => Promise<boolean>) =>
  createApp({ pingDatabase, config, mailer: createMailer(config), db: null as never });

describe('API', () => {
  it('reports a missing database', async () => {
    const res = await app(async () => false).request('/api/health');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'degraded', database: 'down' });
  });

  it('marks every API response, errors included', async () => {
    const broken = app(async () => {
      throw new Error('test failure');
    });
    for (const [path, method, status] of [['health', 'GET', 500], ['nope', 'GET', 404], ['nope', 'POST', 403]] as const) {
      const res = await broken.request(`/api/${path}`, { method });
      expect(res.status, `${method} ${path}`).toBe(status);
      expect(res.headers.get(APP_HEADER)).toBe(APP_HEADER_VALUE);
    }
  });

  it('refuses changes requested by other websites', async () => {
    const send = (headers: Record<string, string>) => app(async () => true).request('/api/nope', { method: 'POST', headers });
    expect((await send({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await send({ origin: 'null' })).status).toBe(403);
    expect((await send({ origin: 'https://example.com' })).status).toBe(404);
  });
});
