import { afterAll } from 'vitest';
import { createHttpApi } from '../../src/client/api/http';
import { hashPassword } from '../../src/server/auth';
import { users } from '../../src/server/schema';
import { ORIGIN, PASSWORD, startServer, type TestServer } from '../support/api';
import { seed } from '../support/seed';
import { describeContract } from './contract';

let server: TestServer;
afterAll(() => server.stop());

describeContract('The server', async () => {
  server = await startServer();
  const passwordHash = await hashPassword(PASSWORD);
  for (const role of ['user', 'admin'] as const) await server.db.insert(users).values({ email: `${role}@example.com`, name: role, role, passwordHash });

  /** The website's own client, with the cookies and origin a browser would add. */
  const browser = () => {
    let cookie = '';
    return createHttpApi(async (path, init) => {
      const response = await server.app.request(path, { ...init, headers: { ...init.headers, origin: ORIGIN, ...(cookie ? { cookie } : {}) } });
      for (const line of response.headers.getSetCookie()) cookie = /Max-Age=0/i.test(line) ? '' : line.split(';')[0]!;
      return response;
    });
  };
  return { one: browser(), two: browser(), enter: (api, who) => api.signIn({ email: `${who}@example.com`, password: PASSWORD }), seed };
});
