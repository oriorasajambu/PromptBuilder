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
  expect(requests.filter((url) => !url.startsWith('blob:') && (url.includes('/api/') || !url.startsWith('http://127.0.0.1:4181/PromptBuilder/')))).toEqual([]);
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

test('sends a builder prompt to the generator, validates variables, and exports a zip', async ({ page, isMobile }) => {
  await page.goto('./characters');
  await page.getByRole('button', { name: 'Enter as user' }).click();
  await page.getByLabel('Name').fill('Tsunade');
  await page.getByLabel('Danbooru tag').fill('tsunade_(naruto)');
  await page.getByRole('button', { name: 'Save character' }).click();
  await expect(page.getByRole('button', { name: /Tsunade.*tsunade \\\(naruto\\\)/ })).toBeVisible();

  await page.goto('./');
  await page.getByRole('radio', { name: /Heroic Villain Angle/ }).check();
  if (isMobile) await page.getByRole('button', { name: 'Your prompt' }).click();
  await page.getByLabel('Prompt name').fill('Heroic Stand');
  await page.getByRole('button', { name: /^Save( prompt)?$/ }).click();
  await expect(page).toHaveURL(/\/PromptBuilder\/prompts\/\d+$/);
  if (isMobile) await page.getByRole('button', { name: 'Your prompt' }).click();
  await page.getByRole('button', { name: 'Use in generator' }).click();

  await expect(page).toHaveURL(/\/PromptBuilder\/generator$/);
  const templateDialog = page.getByRole('dialog');
  await templateDialog.getByLabel('Template name').fill('heroic');
  await expect(templateDialog.getByLabel('Prompt (single line)')).toHaveValue(/1girl, \{\{character\}\}.*determined expression/);
  await templateDialog.getByRole('button', { name: 'Save template' }).click();

  await page.getByRole('button', { name: 'From saved prompt' }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: /Heroic Stand/ }).check();
  await page.getByRole('dialog').getByRole('button', { name: 'Add selected (1)' }).click();
  await expect(page.getByText('heroic_stand.txt')).toBeVisible();
  await page.getByRole('button', { name: 'Delete heroic_stand' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete template' }).click();
  await expect(page.getByText('heroic_stand.txt')).toBeHidden();

  await page.getByRole('button', { name: 'Add template' }).click();
  await templateDialog.getByLabel('Template name').fill('outfit_mix');
  await templateDialog.getByLabel('Prompt (single line)').fill('1girl, {{character}}, {{color}} {{clothes.casual}}');
  await templateDialog.getByRole('button', { name: 'Save template' }).click();

  await page.getByRole('tab', { name: /^Templates/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: /^Characters/ })).toHaveAttribute('aria-selected', 'true');

  await page.getByLabel('Import characters file').setInputFiles({
    name: 'bad.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from([0xc3, 0x28]),
  });
  await expect(page.getByRole('alert')).toContainText('not valid UTF-8');

  await page.getByRole('button', { name: 'Add saved characters' }).click();
  const charactersBox = page.getByLabel('Characters (one per line)');
  await expect(charactersBox).toHaveValue('tsunade \\(naruto\\)');
  await charactersBox.fill('tsunade \\(naruto\\)\nBob');

  await page.getByRole('tab', { name: /Colors & Clothes/ }).click();
  await page.getByLabel('One color phrase per line').fill('crimson\ncobalt');
  await page.getByRole('button', { name: 'From library outfits' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Everyday Clothes.*female/i }).click();
  await page.getByRole('dialog').getByLabel('Slot name').fill('casual');
  await page.getByRole('dialog').getByRole('button', { name: 'Save slot' }).click();

  await page.getByLabel('Seed (optional)').fill('42');
  await page.getByRole('checkbox', { name: /Dry run/ }).check();
  await page.getByRole('button', { name: 'Validate (dry run)' }).click();
  await expect(page.getByRole('heading', { name: 'Dry run: 4 prompts across 2 files' })).toBeVisible();
  await expect(page.getByLabel('Preview for outfit_mix.txt')).toHaveValue(/\{\{color\}\} \{\{clothes\.casual\}\}/);
  await expect(page.getByRole('button', { name: 'Download all (.zip)' })).toBeHidden();

  await page.getByRole('checkbox', { name: /Dry run/ }).uncheck();
  await page.getByRole('button', { name: 'Generate prompts' }).click();
  await expect(page.getByRole('heading', { name: 'Generated 4 prompts across 2 files' })).toBeVisible();
  await expect(page.getByLabel('Preview for outfit_mix.txt')).toHaveValue(/1girl, tsunade \\\(naruto\\\), (crimson|cobalt) /);

  await page.getByRole('button', { name: 'Copy heroic.txt' }).click();
  await expect.poll(() => copied(page)).toMatch(/tsunade \\\(naruto\\\)[\s\S]*\n\(masterpiece:1\.3\).*1girl, Bob/);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download all (.zip)' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('generated-prompts.zip');

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole('button', { name: 'Reset demo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset demo' }).click();
  await expect(page.getByRole('button', { name: 'Enter as user' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('generator')))).toEqual([]);
});
