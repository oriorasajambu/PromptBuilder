import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

describe('loadConfig', () => {
  it('uses port 8080 by default', () => {
    expect(loadConfig({ DATABASE_URL: 'mysql://u:p@db/app', APP_URL: 'http://localhost' }).PORT).toBe(8080);
  });

  it('names a missing setting', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('never repeats a rejected value', () => {
    let message = '';
    try {
      loadConfig({ DATABASE_URL: 'postgres://u:hunter2@db/app' });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('DATABASE_URL');
    expect(message).not.toContain('hunter2');
  });
});
