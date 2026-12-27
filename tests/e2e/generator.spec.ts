import { expect, test } from '@playwright/test';
import { copied, recordCopies, signIn, watchForErrors } from './helpers';

test.use({ viewport: { width: 1440, height: 900 } });
let errors: string[];
test.beforeEach(async ({ page }) => {
  await recordCopies(page);
  errors = watchForErrors(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('imports saved prompts and characters, generates repeatable batches, and clears state on sign-out', async ({ page }) => {
  await signIn(page, 'mira');

  await page.goto('/characters');
  await page.getByLabel('Name').fill('Sakura');
  await page.getByLabel('Danbooru tag').fill('igawa_sakura');
  await page.getByRole('button', { name: 'Save character' }).click();
  await expect(page.getByRole('button', { name: /Sakura.*igawa sakura/ })).toBeVisible();

  await page.getByRole('link', { name: 'Builder' }).click();
  await page.getByRole('radio', { name: /Cowboy Shot/ }).check();
  await page.getByLabel('Prompt name').fill('Cowboy Portrait');
  await page.getByRole('button', { name: 'Save prompt' }).click();
  await expect(page.getByText('Prompt saved.')).toBeVisible();

  await page.getByRole('link', { name: 'Generator' }).click();
  await expect(page.getByRole('heading', { name: 'Generator' })).toBeVisible();

  await page.getByRole('button', { name: 'Add saved characters' }).click();
  await expect(page.getByLabel('Characters (one per line)')).toHaveValue('igawa sakura');
  await page.getByLabel('Characters (one per line)').fill('igawa sakura\nigawa asagi');

  await page.getByRole('tab', { name: /^Templates/ }).click();
  await page.getByRole('button', { name: 'From saved prompt' }).click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('checkbox', { name: /Cowboy Portrait/ }).check();
  await picker.getByRole('button', { name: 'Add selected (1)' }).click();
  await expect(page.getByText('cowboy_portrait.txt')).toBeVisible();

  await page.getByRole('button', { name: 'Generate prompts' }).click();
  await expect(page.getByRole('heading', { name: 'Generated 2 prompts across 1 file' })).toBeVisible();
  await page.getByRole('button', { name: 'Copy cowboy_portrait.txt' }).click();
  await expect.poll(() => copied(page)).toMatch(/1girl, igawa sakura[\s\S]*\n[\s\S]*1girl, igawa asagi/);

  await page.reload();
  await expect(page.getByLabel('Characters (one per line)')).toHaveValue('igawa sakura\nigawa asagi');

  await page.getByRole('button', { name: 'Mira' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('generator')))).toEqual([]);
});
