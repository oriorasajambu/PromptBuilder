import { expect, it } from 'vitest';
import { createDemoApi, DEMO_ACCOUNTS, type KeyValueStore, STATE_KEY } from '../../src/client/demo/demoApi';
import { seed } from '../support/seed';
import { describeContract } from './contract';

function store(): KeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}
const appUrl = 'https://example.com/PromptBuilder';

describeContract('The demo', async () => {
  const data = store();
  return {
    one: createDemoApi({ seed, data, session: store(), appUrl }),
    two: createDemoApi({ seed, data, session: store(), appUrl }),
    enter: (api, who) => api.signIn({ email: DEMO_ACCOUNTS[who], password: '' }),
    seed,
  };
});

it('starts again when the stored data is damaged, and never stores passwords', async () => {
  const data = store();
  const session = store();
  data.setItem(STATE_KEY, '{broken');
  const api = createDemoApi({ seed, data, session, appUrl });
  await api.signIn({ email: DEMO_ACCOUNTS.admin, password: 'my real password' });
  const { link } = await api.admin.createUser({ email: 'new@example.com', name: 'New', role: 'user' });
  expect(link.url).toMatch(/^https:\/\/example\.com\/PromptBuilder\/accept-invite#token=/);
  await api.setPassword({ token: link.url.split('=')[1]!, password: 'another real password' });
  expect(JSON.stringify([...data.values, ...session.values])).not.toContain('real password');
});

it('says so when the browser has no room left, and keeps what was there', async () => {
  const data = store();
  const api = createDemoApi({ seed, data, session: store(), appUrl });
  await api.signIn({ email: DEMO_ACCOUNTS.user, password: '' });
  data.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  const character = { name: 'A', tag: '', gender: 'female', hair: '', eyes: '', extraTags: '' } as const;
  await expect(api.saveCharacter(character)).rejects.toMatchObject({ code: 'limit_reached' });
  expect(await api.characters()).toEqual([]);
});
