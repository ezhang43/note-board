import { chromium, expect, test as base, type Page } from '@playwright/test';
import { add, cards, fontsLoaded, freshBoardEachTest, openFile } from './helpers';

// Automatic backup to a folder (owner request, 2027-01-02): ⋯ → File → Automatic backup… keeps every
// board in a folder on the computer. The browser's own folder window can't be pressed by a test, so it
// answers with a folder from the browser's private disk: a real one otherwise (files, saving, remembering it).

// Each test has a browser profile of its own on the disk, not the usual private window: the Chromium 153 that Playwright
// brings stops altogether when a folder is kept in a private window's database (Chromium 159 doesn't; checked 2027-01-02).
const test = base.extend({
  context: async ({ contextOptions, viewport, storageState, baseURL, launchOptions }, use, info) => {
    const context = await chromium.launchPersistentContext(info.outputPath('profile'), { ...launchOptions, ...contextOptions, viewport, baseURL });
    const { origins } = storageState as Exclude<typeof storageState, string | undefined>;
    await context.addInitScript((kept) => kept.forEach(({ name, value }) => localStorage.setItem(name, value)), origins[0].localStorage);
    await use(context);
    await context.close();
  },
  page: async ({ context }, use) => use(context.pages()[0]),
});

freshBoardEachTest(test);

test.beforeEach(async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const permission = () => (sessionStorage.getItem('ask-again') ? 'prompt' : 'granted');
    Object.assign(FileSystemHandle.prototype, {
      queryPermission: async () => permission(),
      requestPermission: async () => (sessionStorage.removeItem('ask-again'), 'granted'),
    });
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('BusyAnts backups', { create: true }),
    });
  });
  await page.goto('/');
  await fontsLoaded(page);
});

const panel = (page: Page) => page.getByRole('dialog', { name: 'Automatic backup' });
const openPanel = async (page: Page) => (await openFile(page)).getByRole('menuitem', { name: 'Automatic backup…' }).click();

/** The one file in the backup folder (the browser's own half-written copy beside it, .crswap, comes and goes during a save). */
const onlyFile = async (page: Page) => {
  let all: string[][] = [];
  await expect(async () => {
    all = await page.evaluate(async () => {
      const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('BusyAnts backups', { create: true });
      const names: string[] = [];
      for await (const name of (folder as unknown as { keys(): AsyncIterable<string> }).keys()) if (!name.endsWith('.crswap')) names.push(name);
      return Promise.all(names.map(async (name) => [name, await (await (await folder.getFileHandle(name)).getFile()).text()]));
    });
  }).toPass();
  expect(all).toHaveLength(1);
  return { name: all[0][0], text: all[0][1] };
};

async function turnOn(page: Page) {
  await openPanel(page);
  await panel(page).getByRole('button', { name: 'Choose folder…' }).click();
  await expect(panel(page)).toContainText('Saving to the folder “BusyAnts backups”');
  await expect(panel(page)).toContainText('Last backup: just now');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
}

test('pick a folder, and every board is saved there at once and again a minute after a change; Restore from backup reads the file', async ({ page }) => {
  await page.getByLabel('Board name').fill('Home');
  await turnOn(page);
  const first = await onlyFile(page);
  expect(first.name).toMatch(/^BusyAnts - Automatic backup - \d{4}-\d\d-\d\d\.json$/);
  expect(JSON.parse(first.text).boards.home.name).toBe('Home');

  await add(page, 'Note');
  await cards(page).first().getByLabel('Note text').fill('Keep me');
  await page.clock.runFor(61_000);
  await expect.poll(async () => (await onlyFile(page)).text).toContain('Keep me');

  // The file is an ordinary backup.
  await cards(page).first().getByLabel('Note text').fill('Changed');
  const saved = await onlyFile(page);
  const chooser = page.waitForEvent('filechooser');
  await (await openFile(page)).getByRole('menuitem', { name: 'Restore from backup…' }).click();
  await (await chooser).setFiles({ name: saved.name, mimeType: 'application/json', buffer: Buffer.from(saved.text) });
  await page.getByRole('alertdialog').getByRole('button', { name: 'Replace board' }).click();
  await expect(cards(page).first().getByLabel('Note text')).toHaveValue('Keep me');
});

test('after a reload it carries on in the same file, until it is turned off; the file stays', async ({ page }) => {
  await turnOn(page);
  await page.reload();
  await page.getByLabel('Board name').fill('After a reload');
  await page.clock.runFor(61_000);
  await expect.poll(async () => (await onlyFile(page)).text).toContain('After a reload');

  await openPanel(page);
  await panel(page).getByRole('button', { name: 'Turn off' }).click();
  await expect(panel(page).getByRole('button', { name: 'Choose folder…' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.getByLabel('Board name').fill('Not saved');
  await page.clock.runFor(61_000);
  await page.reload();
  await openPanel(page);
  await expect(panel(page).getByRole('button', { name: 'Choose folder…' })).toBeVisible();
  expect((await onlyFile(page)).text).not.toContain('Not saved');
});

test('when the browser wants an OK again, a note says it is paused; Allow saves what changed', async ({ page }) => {
  await turnOn(page);
  await page.evaluate(() => sessionStorage.setItem('ask-again', '1'));
  await page.reload();
  const note = page.locator('.notice-banner');
  await expect(note).toContainText('Automatic backup is paused');
  await page.getByLabel('Board name').fill('Made while paused');
  await page.clock.runFor(61_000);
  expect((await onlyFile(page)).text).not.toContain('Made while paused');
  await note.getByRole('button', { name: 'Allow' }).click();
  await expect(note).toHaveCount(0);
  await expect.poll(async () => (await onlyFile(page)).text).toContain('Made while paused');
});

test('a browser that can’t save to a folder (Firefox, Safari) doesn’t offer it', async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    delete (Window.prototype as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });
  await page.reload();
  const menu = await openFile(page);
  await expect(menu.getByRole('menuitem', { name: 'Download backup' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Automatic backup…' })).toHaveCount(0);
});

test('a board being tried keeps its own backup folder', async ({ page }) => {
  await turnOn(page);
  await page.goto('/?try');
  await openPanel(page);
  await expect(panel(page).getByRole('button', { name: 'Choose folder…' })).toBeVisible();
  await expect(panel(page)).not.toContainText('Saving to the folder');
});
