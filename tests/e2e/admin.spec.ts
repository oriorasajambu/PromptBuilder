import { expect, test } from '@playwright/test';
import { PASSWORD } from '../support/accounts';
import { call, copied, recordCopies, signIn, watchForErrors } from './helpers';

test.use({ viewport: { width: 1280, height: 900 } });
let errors: string[];
test.beforeEach(async ({ page }) => {
  await recordCopies(page);
  errors = watchForErrors(page);
});
test.afterEach(() => expect(errors).toEqual([]));

test('is hidden from other members', async ({ page }) => {
  await signIn(page, 'mira');
  await expect(page.getByRole('link', { name: 'Admin' })).toBeHidden();
  await page.goto('/admin/users');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('adds, deactivates, restores and deletes a user', async ({ page, browser, baseURL }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Admin' }).click();
  const add = async (email: string) => {
    await page.getByRole('button', { name: 'Add user' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Lena Brandt');
    await dialog.getByLabel('Email').fill(email);
    await dialog.getByRole('button', { name: 'Add user' }).click();
  };
  await add('mira@example.com');
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('already has an account');
  await page.keyboard.press('Escape');
  await add('lena@example.com');
  await expect(page.getByText('Invite link ready for Lena Brandt')).toBeVisible();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied.')).toBeVisible();

  const lena = await (await browser.newContext({ baseURL: baseURL! })).newPage();
  await lena.goto(await copied(page));
  await lena.getByLabel('New password').fill(PASSWORD);
  await lena.getByLabel('Repeat password').fill(PASSWORD);
  await lena.getByRole('button', { name: 'Create password' }).click();
  await expect(lena.getByRole('heading', { name: 'Shot' })).toBeVisible();

  await page.reload();
  const row = page.getByRole('row', { name: /Lena Brandt/ });
  await expect(row).toContainText('Active');
  await row.getByRole('button', { name: 'Deactivate' }).click();
  await expect(page.getByRole('button', { name: 'Keep user' })).toBeFocused();
  await page.getByRole('button', { name: 'Deactivate user' }).click();
  await expect(row).toContainText('Deactivated');
  await lena.goto('/prompts');
  await expect(lena.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(row).toContainText('Active');
  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByLabel('Role').selectOption('admin');
  await page.getByRole('button', { name: 'Save user' }).click();
  await expect(row).toContainText('Admin');

  await row.getByRole('button', { name: 'Deactivate' }).click();
  await page.getByRole('button', { name: 'Deactivate user' }).click();
  await row.getByRole('button', { name: 'Delete' }).click();
  const confirm = page.getByRole('button', { name: 'Delete for good' });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/to confirm/).fill('lena@example.com');
  await confirm.click();
  await expect(row).toBeHidden();

  // The only admin can't step down.
  const own = page.getByRole('row', { name: /admin@example\.com/ });
  await expect(own.getByRole('button', { name: 'Deactivate' })).toBeHidden();
  await own.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('dialog').getByLabel('Role').selectOption('user');
  await page.getByRole('button', { name: 'Save user' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('only admin who can sign in');
});

test('edits, protects, archives and adds content', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/admin/content');
  await page.getByRole('searchbox').fill('library');
  await page.getByRole('button', { name: /Library/ }).click();
  const setting = page.getByLabel('Setting');
  await setting.fill('a silent library');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved.')).toBeVisible();
  await expect(setting).toHaveValue('a silent library');

  // Unsaved text is not lost by a click elsewhere.
  await setting.fill('half finished');
  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: /^Bedroom.*Daytime/ }).click();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(setting).toHaveValue('half finished');

  // Someone else saves first.
  type Part = { slug: string; updatedAt: string };
  const { blocks } = await call<{ blocks: Part[] }>(page, 'GET', '/admin/content');
  const part = blocks.find((b) => b.slug === 'background/library/quiet-daytime-study')!;
  await call(page, 'PUT', '/admin/content', { ...part, title: 'From elsewhere' });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('alert')).toContainText('Someone else changed this part');
  await expect(setting).toHaveValue('half finished');
  await page.getByRole('button', { name: 'Load the new version' }).click();
  await expect(page.getByLabel('Variant')).toHaveValue('From elsewhere');

  await page.getByRole('button', { name: 'Archive part' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive part' }).click();
  await expect(page.getByText('Part archived.')).toBeVisible();
  await page.getByRole('button', { name: 'Restore part' }).click();
  await expect(page.getByText('Part restored.')).toBeVisible();

  await page.getByRole('button', { name: 'Add background' }).click();
  await page.getByLabel('Location').selectOption('new');
  await page.getByLabel('Name of the new location').fill('Lighthouse');
  await page.getByLabel('Variant').fill('Storm');
  await setting.fill('lighthouse on a cliff');
  await page.getByLabel('Lighting').fill('lightning');
  await page.getByLabel('Color grade').fill('cold blue');
  await page.getByRole('button', { name: 'Add background' }).last().click();
  await expect(page.getByText('Background added.')).toBeVisible();

  for (const [kind, heading] of [['outfit', 'Clothes and accessories only'], ['shot', 'Suggested pose'], ['pose', 'Tags']] as const) {
    await page.getByLabel('Type').selectOption(kind);
    await expect(page.getByRole('form', { name: /^Edit/ })).toContainText(heading);
    // Saving without a change must be accepted for every kind.
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Changes saved.')).toBeVisible();
  }

  await page.getByRole('link', { name: 'Builder' }).click();
  await page.getByRole('button', { name: /^Background/ }).click();
  await page.getByRole('searchbox').fill('lighthouse');
  await expect(page.getByRole('radio', { name: /Lighthouse.*Storm/ })).toBeVisible();
});

test('uploads a cropped image, assigns it and undoes that', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/admin/images');
  await expect(page.getByRole('button', { name: 'Unassigned (62)' })).toBeVisible();

  const chooser = page.getByLabel('Image file');
  await chooser.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await expect(page.getByRole('alert')).toContainText("can't be read as an image");
  await page.keyboard.press('Escape');

  // Left half red, right half blue.
  const picture = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 2000, height: 1000 });
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ff0000';
    context.fillRect(0, 0, 1000, 1000);
    context.fillStyle = '#0000ff';
    context.fillRect(1000, 0, 1000, 1000);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await chooser.setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') });
  await page.getByLabel('Left to right').fill('1');
  await page.getByRole('dialog').getByRole('button', { name: 'Upload image' }).click();
  await expect(page.getByText('Image uploaded.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unassigned (63)' })).toBeVisible();

  const card = page.getByRole('listitem').last();
  const image = card.getByRole('img');
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight])).toEqual([640, 800]);
  const color = await image.evaluate((e: HTMLImageElement) => {
    const context = document.createElement('canvas').getContext('2d')!;
    context.drawImage(e, 0, 0);
    return [...context.getImageData(5, 5, 1, 1).data.slice(0, 3)];
  });
  expect(color[2]).toBeGreaterThan(200);
  expect(color[0]).toBeLessThan(60);

  await card.getByLabel('Background').selectOption('background/arcade/night-neon-retro');
  await expect(page.getByText('Assigned to Arcade')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assigned (65)' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Unassigned (63)' })).toBeVisible();
  await page.getByRole('listitem').last().getByLabel('Background').selectOption('background/arcade/night-neon-retro');
  await expect(page.getByText('Assigned to Arcade')).toBeVisible();

  await page.getByRole('link', { name: 'Builder' }).click();
  await page.getByRole('button', { name: /^Background/ }).click();
  await page.getByRole('searchbox').fill('arcade');
  await expect(page.getByText('No image')).toBeHidden();
  await expect(page.locator('label img')).toHaveAttribute('src', /^\/api\/media\/[0-9a-f]{32}\.webp$/);

  await page.goto('/admin/images');
  await page.getByRole('button', { name: /^Assigned/ }).click();
  await page.getByRole('listitem').last().getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete image' }).click();
  await expect(page.getByRole('button', { name: 'Assigned (64)' })).toBeVisible();
});
test('form comes into view on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, 'admin'); await page.goto('/admin/content');
  await page.getByRole('button', { name: /^Bathroom.*Steamy/ }).click();
  await expect(page.getByRole('heading', { name: 'Bathroom' })).toBeInViewport();
});
