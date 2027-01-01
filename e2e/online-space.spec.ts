import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded, more, openFile } from './helpers';

// Warn before the boards are full (owner OK, 2027-01-02, idea #14 of the competitor report): how much of
// the online space is used shows in the File menu, and a note says so once it is over 80% full.

const LIMIT = 900_000;
const space = (page: Page) => page.getByRole('group', { name: 'Online space' });
const note = (page: Page) => page.locator('.notice-banner:visible');

/** Opens the app as a demo person whose Trash holds a board of `part` of the online limit (Trash counts, and isn't drawn). */
async function openWith(page: Page, part: number) {
  const name = `Space${Math.random().toString(36).slice(2, 8)}`;
  const empty = { name: '', cards: {}, columns: {}, order: [], snap: false };
  const text = 'x'.repeat(Math.round(part * LIMIT));
  const cards = { c1: { id: 'c1', kind: 'note', title: '', text, x: 0, y: 0, w: 240, collapsed: false } };
  const big = { ...empty, name: 'Old plans', cards, order: ['c1'] };
  const saved = { version: 8, home: 'home', boards: { home: { ...empty, name: 'Home' } }, trash: { old: { board: big, deletedAt: Date.now(), cards: [] } } };
  await page.addInitScript(
    ([key, data]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, data);
    },
    [`demo-${name.toLowerCase()}:note-board:v1`, JSON.stringify(saved)] as const,
  );
  await page.goto(`/?demo-user=${name}`);
  await fontsLoaded(page);
}

test('the File menu shows how much of the online space is used', async ({ page }) => {
  await openWith(page, 0.3);
  await openFile(page);
  await expect(space(page)).toContainText('30% used');
  await expect(space(page)).not.toContainText('makes room');
  await expect(note(page)).toHaveCount(0);
});

test('nothing about online space where nothing is saved online', async ({ page }) => {
  await page.goto('/');
  await openFile(page);
  await expect(space(page)).toHaveCount(0);
});

test('over 80% full a note says so once; deleting a board for good makes room', async ({ page }) => {
  await openWith(page, 0.85);
  await expect(note(page)).toContainText('Your online space is 85% full.');
  // Another note (an empty board has no picture) takes its place, and it is back once that one is closed.
  await (await openFile(page)).getByRole('menuitem', { name: 'Download as picture (PNG)' }).click();
  await expect(note(page)).toHaveText('Nothing on this board to save yet.');
  await note(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(note(page)).toContainText('Your online space is 85% full.');
  // So does the one about ticked items, which goes by itself.
  await page.keyboard.press('Control+Shift+Backspace');
  await expect(note(page)).toHaveText('No completed items on this board');
  await expect(note(page)).toContainText('Your online space is 85% full.');
  await note(page).getByRole('button', { name: 'Dismiss' }).click();
  await openFile(page);
  await expect(space(page)).toContainText('85% used');
  await expect(space(page)).toContainText('makes room');
  await page.reload();
  await expect((await more(page)).getByRole('button', { name: 'File', exact: true })).toBeVisible();
  await page.waitForTimeout(3500); // longer than the note's wait
  await expect(note(page)).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await page.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: /^Trash/ }).click();
  await page.getByRole('dialog', { name: 'Trash' }).getByRole('button', { name: 'Delete now' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.keyboard.press('Escape');
  await openFile(page);
  await expect(space(page)).toContainText('Less than 1% used');
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the ⋯ sheet’s File menu shows it too, and nothing sticks out sideways', async ({ page }) => {
    await openWith(page, 0.96);
    await expect(note(page)).toContainText('96% full');
    // The note uses the phone's width, not half of it.
    expect((await note(page).boundingBox())!.width).toBeGreaterThan(300);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    const sheet = page.getByRole('dialog', { name: 'More' });
    await sheet.getByRole('button', { name: 'File', exact: true }).tap();
    await expect(space(page)).toContainText('96% used');
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
});
