import type { ApiClient } from '../../shared/api';
import type { Seed } from '../../shared/content';
import { createDemoApi, type KeyValueStore } from './demoApi';

/** Lasts until the page is closed. Used when the browser blocks storage. */
function memoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}
function browserStore(): KeyValueStore {
  try {
    localStorage.setItem('promptbuilder:test', '1');
    localStorage.removeItem('promptbuilder:test');
    return localStorage;
  } catch {
    return memoryStore();
  }
}

export async function createBrowserDemoApi(): Promise<ApiClient> {
  const { default: seed } = await import('../../../content/seed.json');
  const store = browserStore();
  // The import script has already checked this file.
  return createDemoApi({
    seed: seed as Seed,
    data: store,
    session: store,
    appUrl: `${window.location.origin}${import.meta.env.BASE_URL}`.replace(/\/$/, ''),
  });
}
