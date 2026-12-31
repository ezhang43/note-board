import { expect, test, type Browser, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

const tag = () => Math.random().toString(36).slice(2, 8);

async function person(browser: Browser, name: string, path = '/') {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const url = new URL(path, 'http://x');
  url.searchParams.set('demo-user', name);
  await page.goto(url.pathname + url.search);
  await fontsLoaded(page);
  return Object.assign(page, { errors });
}

async function signedOutVisitor(browser: Browser, link: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const path = link.replace(/^https?:\/\/[^/]+/, '');
  await page.goto(path);
  await fontsLoaded(page);
  return Object.assign(page, { errors });
}

const boardName = (page: Page) => page.getByLabel('Board name');
const toolbar = (page: Page) => page.locator('header.toolbar');
const panel = (page: Page) => page.getByRole('dialog', { name: /Share/ });

async function openShare(page: Page) {
  if (!(await panel(page).isVisible())) await toolbar(page).getByRole('button', { name: 'Share' }).click();
  await expect(panel(page)).toBeVisible();
}

test('Allow visitors to copy is off by default; opting in exposes Copy to my BusyAnts and clones into a private board', async ({ browser }) => {
  const t = tag();
  const alice = await person(browser, `Alice${t}`);

  // Alice creates and publishes a board.
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();
  await boardName(alice).fill('Tokyo Trip');
  await toolbar(alice).getByRole('button', { name: 'Note', exact: true }).click();
  await alice.keyboard.type('Shibuya ramen spot');
  await alice.keyboard.press('Escape');

  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
  const pubLinkBox = panel(alice).getByLabel('Public page link');
  await expect(pubLinkBox).toHaveValue(/\/p\/\?id=/);
  const pubLink = await pubLinkBox.inputValue();
  const pid = new URL(pubLink).searchParams.get('id')!;

  // Toggle is OFF by default.
  const toggle = panel(alice).getByRole('checkbox', { name: 'Allow visitors to copy this board' });
  await expect(toggle).not.toBeChecked();

  // Signed-out public page hides "Copy to my BusyAnts" while toggle is off.
  const viewer = await signedOutVisitor(browser, pubLink);
  await expect(viewer.getByRole('heading', { name: 'Tokyo Trip' })).toBeVisible({ timeout: 8000 });
  await expect(viewer.getByRole('link', { name: 'Copy to my BusyAnts' })).toHaveCount(0);

  // Even visiting /?copy=<pid> directly while opted out refuses to copy.
  const bobBlocked = await person(browser, `BobBlocked${t}`, `/?copy=${pid}`);
  await expect(bobBlocked.getByRole('status')).toContainText(/Copying is turned off/i, { timeout: 8000 });
  expect(bobBlocked.url()).not.toContain('copy=');

  // Alice turns ON "Allow visitors to copy this board": button appears live on the public page.
  await toggle.check();
  await expect(toggle).toBeChecked();
  const copyLink = viewer.getByRole('link', { name: 'Copy to my BusyAnts' });
  await expect(copyLink).toBeVisible({ timeout: 8000 });
  const href = await copyLink.getAttribute('href');
  expect(href).toContain(`?copy=${pid}`);

  // Bob opens /?copy=<pid>, sees a confirmation dialog first; Cancel adds nothing, Copy board creates his private copy.
  const bobCancel = await person(browser, `BobCancel${t}`, `/?copy=${pid}`);
  await expect(bobCancel.getByRole('alertdialog')).toContainText('Copy “Tokyo Trip” to your boards?', { timeout: 8000 });
  await bobCancel.getByRole('button', { name: 'Cancel' }).click();
  await expect(boardName(bobCancel)).not.toHaveValue('Tokyo Trip');

  const bob = await person(browser, `Bob${t}`, `/?copy=${pid}`);
  await expect(bob.getByRole('alertdialog')).toContainText('Copy “Tokyo Trip” to your boards?', { timeout: 8000 });
  await bob.getByRole('button', { name: 'Copy board' }).click();
  await expect(boardName(bob)).toHaveValue('Tokyo Trip', { timeout: 8000 });
  await expect(bob.getByLabel('Note text').first()).toHaveValue('Shibuya ramen spot');
  expect(bob.url()).not.toContain('copy=');

  await bob.getByLabel('Note text').first().fill('Bob’s own ramen list');
  await expect(alice.getByLabel('Note text').first()).toHaveValue('Shibuya ramen spot');

  // Phone layout check (360px): header keeps title visible alongside compact Copy button (>= 44px tall).
  const phoneCtx = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true });
  const phoneViewer = await phoneCtx.newPage();
  await phoneViewer.goto(pubLink.replace(/^https?:\/\/[^/]+/, ''));
  await fontsLoaded(phoneViewer);
  const phoneCopy = phoneViewer.getByRole('link', { name: 'Copy to my BusyAnts' });
  await expect(phoneCopy).toBeVisible({ timeout: 8000 });
  const phoneCopyBox = (await phoneCopy.boundingBox())!;
  const phoneTitleBox = (await phoneViewer.getByRole('heading', { name: 'Tokyo Trip' }).boundingBox())!;
  expect(phoneCopyBox.height).toBeGreaterThanOrEqual(44);
  expect(phoneTitleBox.width).toBeGreaterThanOrEqual(70);
  await phoneCtx.close();

  // Alice turns it back OFF: button disappears live on the public page.
  await toggle.uncheck();
  await expect(copyLink).toHaveCount(0, { timeout: 8000 });

  expect(alice.errors).toEqual([]);
  expect(viewer.errors).toEqual([]);
  expect(bob.errors).toEqual([]);
  expect(bobCancel.errors).toEqual([]);
  expect(bobBlocked.errors).toEqual([]);
});
