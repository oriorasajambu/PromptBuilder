import { expect, test } from '@playwright/test';
import { copied, recordCopies, watchForErrors } from './helpers';

let errors: string[];
let requests: string[];
test.beforeEach(async ({ page }) => {
  await recordCopies(page);
  errors = watchForErrors(page);
  requests = [];
  page.on('request', (request) => requests.push(request.url()));
});
test.afterEach(() => {
  expect(errors).toEqual([]);
  // The demo has no server. Asking for one would only fail on GitHub Pages.
  expect(requests.filter((url) => url.includes('/api/') || !url.startsWith('http://127.0.0.1:4181/PromptBuilder/'))).toEqual([]);
});

test('builds, saves and finds a prompt again, also through a deep link', async ({ page, isMobile }) => {
  // Opened on an inner page, which GitHub Pages does not know.
  await page.goto('./prompts');
  await expect(page.getByText('Everything you save stays in this browser.')).toBeVisible();
  await page.getByRole('button', { name: 'Enter as user' }).click();
  await expect(page.getByRole('heading', { name: 'No prompts yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Build a prompt' }).click();

  await page.getByRole('radio', { name: /Heroic Villain Angle/ }).check();
  await page.getByRole('navigation', { name: 'Prompt parts' }).or(page.getByRole('region', { name: 'Prompt parts' })).getByRole('button', { name: /^Background/ }).click();
  const library = page.getByRole('radio', { name: /Library/ });
  await library.check();
  const picture = page.locator('label', { has: library }).getByRole('presentation');
  await expect.poll(() => picture.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(100);
  if (isMobile) await page.getByRole('button', { name: 'Your prompt' }).click();
  // The word list for counting is found below the repository name too.
  await expect(page.getByText(/^Character: \d+ tokens, \d chunks?$/)).toBeVisible();
  await page.getByRole('button', { name: /^Save( prompt)?$/ }).click();
  await expect(page).toHaveURL(/\/PromptBuilder\/prompts\/\d+$/);

  await page.reload();
  await expect(page.getByRole('radio', { name: /Heroic Villain Angle/ })).toBeChecked();
  await page.getByRole('button', { name: /^Copy( prompt)?$/ }).click();
  await expect.poll(() => copied(page)).toMatch(/1girl[\s\S]*BREAK/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows the admin pages, invites within the browser, and can be reset', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Enter as admin' }).click();
  await expect(page.getByRole('heading', { name: 'Shot' })).toBeVisible();
  await page.goto('./admin/images');
  await expect(page.getByText('Uploads are turned off in the demo.')).toBeVisible();
  await page.getByRole('listitem').first().getByLabel('Background').selectOption('background/arcade/night-neon-retro');
  await expect(page.getByText('Assigned to Arcade')).toBeVisible();
  await page.goto('./admin/users');
  await page.getByRole('button', { name: 'Add user' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Lena');
  await page.getByRole('dialog').getByLabel('Email').fill('lena@example.com');
  await page.getByRole('dialog').getByRole('button', { name: 'Add user' }).click();
  const link = await page.getByRole('textbox', { name: 'Link' }).inputValue();
  expect(link).toContain('/PromptBuilder/accept-invite#token=');
  await page.goto(link);
  await expect(page.getByText("Don't use a real one.")).toBeVisible();

  await page.goto('./admin/images');
  await expect(page.getByRole('button', { name: 'Unassigned (61)' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset demo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset demo' }).click();
  await expect(page.getByRole('button', { name: 'Enter as admin' })).toBeVisible();
  await page.getByRole('button', { name: 'Enter as admin' }).click();
  await expect(page.getByRole('heading', { name: 'Shot' })).toBeVisible();
  await page.goto('./admin/images');
  await expect(page.getByRole('button', { name: 'Unassigned (62)' })).toBeVisible();
});

test('remembers the theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  await page.getByRole('button', { name: 'Enter as user' }).click();
  await page.getByRole('button', { name: 'Use dark theme' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
