import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { add, cards, freshBoardEachTest } from './helpers';

// Backup (owner request, 2026-10-05): File menu → download the board as a backup file or as
// readable text, and restore a backup.

freshBoardEachTest();

async function fileMenu(page: Page, item: string) {
  await page.locator('header.toolbar').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

async function download(page: Page, item: string) {
  const waiting = page.waitForEvent('download');
  await fileMenu(page, item);
  const d = await waiting;
  return { name: d.suggestedFilename(), text: readFileSync((await d.path())!, 'utf8') };
}

test('Download backup saves the whole board as a file, which Restore from backup puts back (Ctrl+Z undoes it)', async ({ page }, info) => {
  await page.getByLabel('Board name').fill('Home');
  await add(page, 'Note');
  await cards(page).first().getByLabel('Note text').fill('Keep me');
  const backup = await download(page, 'Download backup');
  expect(backup.name).toMatch(/^BusyAnts - Home - \d{4}-\d\d-\d\d\.json$/);
  expect(JSON.parse(backup.text).boards.home.name).toBe('Home');

  // Change the board, then restore the backup.
  await cards(page).first().getByLabel('Note text').fill('Changed');
  await add(page, 'Note');
  const file = info.outputPath('backup.json');
  writeFileSync(file, backup.text);
  const chooser = page.waitForEvent('filechooser');
  await fileMenu(page, 'Restore from backup…');
  await (await chooser).setFiles(file);
  await page.getByRole('alertdialog', { name: 'Replace this board with the backup?' }).getByRole('button', { name: 'Replace board' }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first().getByLabel('Note text')).toHaveValue('Keep me');

  await page.mouse.click(5, 300); // leave any text box, so Ctrl+Z undoes the restore
  await page.keyboard.press('Control+z');
  await expect(cards(page)).toHaveCount(2);
});

test('a file that isn’t a BusyAnts backup changes nothing and says so', async ({ page }, info) => {
  await add(page, 'Note');
  const file = info.outputPath('not-a-backup.json');
  writeFileSync(file, '{"hello": 1}');
  const chooser = page.waitForEvent('filechooser');
  await fileMenu(page, 'Restore from backup…');
  await (await chooser).setFiles(file);
  await expect(page.locator('.notice-banner')).toContainText('isn’t a BusyAnts backup');
  await expect(cards(page)).toHaveCount(1);
});

test('Download as text saves the board as readable Markdown', async ({ page }) => {
  await add(page, 'Checklist');
  await cards(page).first().getByLabel('List title').fill('Groceries');
  await cards(page).first().getByLabel('Item text').first().fill('Milk');
  const text = await download(page, 'Download as text');
  expect(text.name).toMatch(/\.md$/);
  expect(text.text).toContain('# My first board');
  expect(text.text).toContain('### Groceries');
  expect(text.text).toContain('- [ ] Milk');
});

test('a backup of every board isn’t put in place when the boards as they are can’t be kept in Version history first (Gemini review, 2026-12-29)', async ({ page }, info) => {
  await page.getByLabel('Board name').fill('Home');
  const backup = await download(page, 'Download backup');
  const file = info.outputPath('backup.json');
  writeFileSync(file, backup.text);
  // A board made since, which only Version history could bring back.
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await page.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();
  await page.getByLabel('Board name').fill('Made since');
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key.startsWith('note-board:version:')) throw new DOMException('full', 'QuotaExceededError');
      save.call(this, key, value);
    };
  });
  const chooser = page.waitForEvent('filechooser');
  await fileMenu(page, 'Restore from backup…');
  await (await chooser).setFiles(file);
  await page.getByRole('alertdialog', { name: 'Replace all your boards with the backup?' }).getByRole('button', { name: 'Replace all boards' }).click();
  await expect(page.locator('.notice-banner')).toContainText('nothing was changed');
  await expect(page.getByLabel('Board name')).toHaveValue('Made since');
});

test('a backup with damaged ids in it still opens, with everything else in place (Gemini review, 2026-12-29)', async ({ page }, info) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  const file = info.outputPath('odd.json');
  const blank = { snap: true, cards: {}, columns: {}, order: [] };
  const odd = { a: { kind: 'note', text: 'Still here', x: 40, y: 40 }, b: { kind: 'board', boardId: 'constructor', x: 400, y: 40 } };
  writeFileSync(file, JSON.stringify({ version: 7, home: 'home', boards: { home: { ...blank, name: 'Odd', cards: odd, order: ['toString', 'a', 'b'] }, two: { ...blank, name: 'Two' } } }));
  const chooser = page.waitForEvent('filechooser');
  await fileMenu(page, 'Restore from backup…');
  await (await chooser).setFiles(file);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Replace all boards' }).click();
  await expect(page.getByLabel('Board name')).toHaveValue('Odd');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first().getByLabel('Note text')).toHaveValue('Still here');
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Boards' }).getByText('Two', { exact: true })).toBeVisible();
  expect(crashes).toEqual([]);
});
