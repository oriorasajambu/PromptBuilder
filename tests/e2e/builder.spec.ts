import { expect, test } from '@playwright/test';
import { PASSWORD } from '../support/accounts';
import { call, copied, recordCopies, signIn, watchForErrors } from './helpers';

test.use({ viewport: { width: 1440, height: 900 } });
let errors: string[];
test.beforeEach(async ({ page }) => {
  if (!test.info().title.includes('without https')) await recordCopies(page);
  errors = watchForErrors(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('from invite to a saved prompt that follows an admin edit, while a custom one stays', async ({ page, browser }) => {
  test.slow();
  const adminPage = await (await browser.newContext({ baseURL: new URL(test.info().project.use.baseURL!).href })).newPage();
  await signIn(adminPage, 'admin');
  const { link } = await call<{ link: { url: string } }>(adminPage, 'POST', '/admin/users', { email: 'new@example.com', name: 'New', role: 'user' });

  await page.goto(link.url);
  await expect(page.getByText('for new@example.com')).toBeVisible();
  await page.getByLabel('New password').fill('short');
  await page.getByLabel('Repeat password').fill('short');
  await page.getByRole('button', { name: 'Create password' }).click();
  await expect(page.getByLabel('New password')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByLabel('Repeat password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create password' }).click();

  // Choosing a shot fills in what it suggests.
  await page.getByRole('radio', { name: /Heroic Villain Angle/ }).check();
  const panel = page.getByRole('complementary', { name: 'Your prompt' });
  await expect(panel).toContainText('determined expression');
  await expect(panel).toContainText('768 × 1344 px');
  await page.getByRole('button', { name: /^Background/ }).click();
  await page.getByRole('searchbox').fill('rooftop sunset');
  await expect(page.getByText('1 option', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: /School Rooftop/ }).check();
  await expect(panel).toContainText('BREAK');
  // A long name is shortened and does not push the controls out of view.
  for (const area of [page.getByRole('region', { name: 'Prompt parts' }), panel])
    expect(await area.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await expect(panel).toContainText(/Background: \d+ tokens, 2 chunks/);

  await page.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(page.getByText('Prompt copied.')).toBeVisible();
  expect(await copied(page)).toMatch(/^\(masterpiece:1\.3\)[\s\S]*1girl,[\s\S]*,\nBREAK\n\(detailed background:1\.2\), anime school rooftop at sunset/);

  await page.getByRole('button', { name: 'Save prompt' }).click();
  await expect(page).toHaveURL(/\/prompts\/\d+$/);
  await expect(page.getByText('Prompt saved.')).toBeVisible();
  await expect(page.getByLabel('Prompt name')).toHaveValue('School Rooftop');
  await expect(page.getByRole('button', { name: 'Save prompt' })).toBeDisabled();

  // The same parts once more, edited by hand.
  await page.getByRole('link', { name: 'Builder' }).click();
  await expect(panel).not.toContainText('BREAK');
  await page.getByRole('button', { name: /^Background/ }).click();
  await page.getByRole('radio', { name: /School Rooftop.*Sunset/ }).check();
  await page.getByLabel('Prompt name').fill('By hand');
  await page.getByRole('button', { name: 'Edit text by hand' }).click();
  await page.getByLabel('Prompt text').fill('my own words\nBREAK\nold rooftop');
  await page.getByRole('button', { name: 'Save prompt' }).click();
  await expect(page.getByText('Prompt saved.')).toBeVisible();

  type Part = { slug: string; title: string; description: string; payload: Record<string, string>; updatedAt: string };
  const { blocks } = await call<{ blocks: Part[] }>(adminPage, 'GET', '/admin/content');
  const part = blocks.find((b) => b.slug === 'background/school-rooftop/sunset-romantic-dramatic')!;
  await call(adminPage, 'PUT', '/admin/content', { ...part, payload: { ...part.payload, setting: 'a completely new rooftop' } });

  await page.goto('/prompts');
  const cards = page.getByRole('listitem');
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: 'By hand' })).toContainText('Custom');
  await page.getByRole('button', { name: 'Copy School Rooftop' }).click();
  await expect(page.getByText('Prompt copied.')).toBeVisible();
  expect(await copied(page)).toContain('a completely new rooftop');
  await page.getByRole('button', { name: 'Copy By hand' }).click();
  await expect.poll(() => copied(page)).toBe('my own words\nBREAK\nold rooftop');

  await page.getByRole('button', { name: 'Delete By hand' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete prompt' }).click();
  await expect(cards).toHaveCount(1);
});

test('keeps an unsaved draft, and clears it on sign-out', async ({ page }) => {
  await signIn(page, 'mira');
  await page.getByRole('radio', { name: /Cowboy Shot/ }).check();
  await page.getByLabel('Extra tags').fill('rain');
  await page.reload();
  await expect(page.getByRole('radio', { name: /Cowboy Shot/ })).toBeChecked();
  await expect(page.getByLabel('Extra tags')).toHaveValue('rain');
  await page.getByRole('button', { name: 'Mira' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('draft')))).toEqual([]);
});

test('works with the keyboard alone', async ({ page }) => {
  await signIn(page, 'mira');
  await page.getByRole('radio').first().focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('radio', { name: /Standard Key Visual/ })).toBeChecked();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: /Heroic Villain Angle/ })).toBeChecked();
  await page.getByRole('button', { name: 'Edit text by hand' }).press('Enter');
  await page.getByRole('button', { name: 'Go back to automatic' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Keep my text' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByLabel('Prompt text')).toBeVisible();
});

test('shuffles around locked parts, and swaps the outfit with the character', async ({ page }) => {
  await signIn(page, 'mira');
  await page.goto('/characters');
  await page.getByLabel('Name').fill('Daniel');
  await page.getByLabel('Danbooru tag').fill('daniel_(example)');
  await page.getByRole('radio', { name: 'Male (1boy)' }).check();
  await page.getByLabel('Hair').fill('black hair');
  await page.getByRole('button', { name: 'Save character' }).click();
  await expect(page.getByRole('button', { name: /Daniel.*1boy, daniel \\\(example\\\), black hair/ })).toBeVisible();

  await page.getByRole('link', { name: 'Builder' }).click();
  await page.getByRole('button', { name: /^Outfit/ }).click();
  await page.getByRole('radio', { name: /Steampunk Inventor/ }).check();
  await page.getByRole('button', { name: 'Lock outfit' }).click();
  for (let i = 0; i < 3; i += 1) await page.getByRole('button', { name: 'Shuffle unlocked parts' }).click();
  await expect(page.getByRole('button', { name: /^Outfit/ })).toContainText('Steampunk Inventor');
  await expect(page.getByRole('button', { name: /^Background/ })).not.toContainText('Not chosen');

  await page.getByLabel('Character').selectOption('Daniel');
  await expect(page.getByText('Outfit replaced to match the character.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Outfit/ })).toContainText('Steampunk Engineer Suit');
  await expect(page.getByRole('complementary')).toContainText('1boy, daniel \\(example\\), black hair');
});

test('explains what a reference sheet leaves out', async ({ page }) => {
  await signIn(page, 'mira');
  await page.getByRole('button', { name: /^Background/ }).click();
  await page.getByRole('radio', { name: /Library/ }).check();
  await page.getByRole('button', { name: /^Shot/ }).click();
  await page.getByRole('radio', { name: /Expression Reference Sheet/ }).check();
  const panel = page.getByRole('complementary');
  await expect(panel).toContainText('your background is left out');
  await expect(panel).not.toContainText('BREAK');
});

test('signs in with a deep link, and explains wrong passwords', async ({ page }) => {
  await page.goto('/characters');
  await page.getByLabel('Email').fill('mira@example.com');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Email or password is incorrect');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Characters' })).toBeVisible();
  await page.goto('/nowhere');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.goto('/prompts/999999');
  await expect(page.getByRole('heading', { name: 'Prompt not found' })).toBeVisible();
  await page.goto('/reset-password#token=used');
  await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
});

test('notices a sleeping server, a lost connection and an ended session, without losing work', async ({ page }) => {
  await signIn(page, 'mira');
  await page.getByRole('radio', { name: /Cowboy Shot/ }).check();

  await page.route('**/api/prompts', (route) => route.abort());
  await page.getByRole('button', { name: 'Save prompt' }).click();
  await expect(page.getByRole('alert')).toContainText("Couldn't reach the server");

  await page.unroute('**/api/prompts');
  await page.route('**/api/prompts', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>App is asleep</h1>' }));
  await page.getByRole('button', { name: 'Save prompt' }).click();
  await expect(page.getByRole('heading', { name: 'The server is asleep' })).toBeVisible();
  await page.unroute('**/api/prompts');
  await page.getByRole('button', { name: 'Wake up server' }).click();
  await expect(page.getByRole('radio', { name: /Cowboy Shot/ })).toBeChecked();

  await page.context().clearCookies();
  await page.getByRole('button', { name: 'Save prompt' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill('mira@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('radio', { name: /Cowboy Shot/ })).toBeChecked();
});

test('copies without https', async ({ page }) => {
  await recordCopies(page, { modern: false });
  await signIn(page, 'mira');
  const button = page.getByRole('button', { name: 'Copy prompt' });
  await button.click();
  await expect(page.getByText('Prompt copied.')).toBeVisible();
  expect(await copied(page)).toMatch(/^\(masterpiece:1\.3\)/);
  await expect(button).toBeFocused();
});
