import { expect, test } from '@playwright/test';
import { copied, recordCopies, signIn, watchForErrors } from './helpers';

test('builds and saves a prompt on a phone', async ({ page }) => {
  const errors = watchForErrors(page);
  await recordCopies(page);
  await signIn(page, 'phone');
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const parts = page.getByRole('navigation', { name: 'Prompt parts' });
  await parts.getByRole('button', { name: 'Background' }).click();
  await page.getByRole('radio', { name: /Library/ }).check();
  await page.getByRole('button', { name: 'Lock background' }).click();
  await page.getByRole('button', { name: 'Shuffle unlocked parts' }).click();
  await expect(page.getByRole('radio', { name: /Library/ })).toBeChecked();
  expect(await fits()).toBe(true);
  await expect(page.getByRole('button', { name: 'Pat' })).toBeHidden();

  const drawer = page.getByRole('button', { name: 'Your prompt' });
  await expect(page.getByLabel('Prompt name')).toBeHidden();
  await drawer.click();
  await page.getByLabel('Prompt name').fill('On the go');
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => copied(page)).toContain('BREAK');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/prompts\/\d+$/);

  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Prompts' }).click();
  await expect(page.getByRole('heading', { name: 'On the go' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Characters' })).toBeHidden();
  expect(await fits()).toBe(true);
  for (const path of ['/characters', '/generator', '/account']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await fits(), path).toBe(true);
  }
  expect(errors).toEqual([]);
});
