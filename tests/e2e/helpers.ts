import { expect, type Page } from '@playwright/test';
import { ACCOUNTS, PASSWORD } from '../support/accounts';

export async function signIn(page: Page, who: keyof typeof ACCOUNTS, path = './') {
  await page.goto(path);
  await page.getByLabel('Email').fill(ACCOUNTS[who].email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeHidden();
}

/** Sends a request as the signed-in person, for steps that have no page yet. */
export async function call<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const response = await page.request.fetch(`/api${path}`, {
    method,
    headers: { origin: new URL(page.url()).origin },
    ...(body === undefined ? {} : { data: body }),
  });
  expect(response.ok(), `${method} ${path}: ${response.status()}`).toBe(true);
  return (await response.json()) as T;
}

/**
 * Records what the page copies instead of touching the real clipboard, which all tests and the
 * person running them share. With `modern: false` the page has to use the older way, as without https.
 */
export async function recordCopies(page: Page, { modern = true } = {}) {
  await page.addInitScript((isModern) => {
    const store = window as unknown as { copied: string };
    store.copied = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: isModern ? { writeText: async (text: string) => void (store.copied = text) } : undefined,
    });
    document.addEventListener('copy', (event) => {
      const area = document.activeElement as HTMLTextAreaElement;
      store.copied = area.value.slice(area.selectionStart, area.selectionEnd);
      event.preventDefault();
    });
  }, modern);
}
export const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied: string }).copied);

export function watchForErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    // The browser itself reports refused requests, which some tests cause on purpose.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
  });
  return errors;
}
