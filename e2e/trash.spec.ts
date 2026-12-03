import { expect, test, type Page } from '@playwright/test';
import { boardPos, cards, fontsLoaded } from './helpers';

// Trash for deleted boards (job 376, owner decisions 2026-12-04): a deleted board waits in Trash for
// 30 days; Restore puts it and its card back, Delete now asks first and removes it for good.

const boardName = (page: Page) => page.getByLabel('Board name');
const boardsMenu = (page: Page) => page.getByRole('menu', { name: 'Boards' });
const trash = (page: Page) => page.getByRole('dialog', { name: 'Trash' });
const trashRow = (page: Page) => boardsMenu(page).getByRole('menuitem', { name: /^Trash/ });

async function openBoardsMenu(page: Page) {
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(boardsMenu(page)).toBeVisible();
}

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d: Date) => `${SHORT[d.getMonth()]} ${d.getDate()}`;

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as Page & { errors?: string[] }).errors = errors;
  await page.goto(`/?demo-user=Trash${Math.random().toString(36).slice(2, 8)}`);
  await fontsLoaded(page);
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors?: string[] }).errors).toEqual([]);
});

test('a deleted board waits in Trash; Restore puts it and its card back; Delete now asks and removes it for good', async ({ page }) => {
  await boardName(page).fill('Home');
  await openBoardsMenu(page);
  // No Trash row while Trash is empty.
  await expect(trashRow(page)).toHaveCount(0);
  await boardsMenu(page).getByRole('menuitem', { name: 'Add a sub-board here' }).click();
  await cards(page).first().getByRole('button', { name: 'Open board' }).click();
  await boardName(page).fill('Old plans');
  await page.getByRole('button', { name: 'Back to Home' }).click();
  await expect(cards(page)).toHaveCount(1);
  const before = await boardPos(cards(page).first());

  // Delete it from the Boards menu.
  await openBoardsMenu(page);
  await boardsMenu(page).getByRole('button', { name: 'Delete board Old plans' }).click();
  const question = page.getByRole('alertdialog', { name: 'Delete “Old plans”?' });
  await expect(question).toContainText('Trash');
  await question.getByRole('button', { name: 'Delete board' }).click();
  await expect(cards(page)).toHaveCount(0);

  // Trash lists it with its dates.
  await openBoardsMenu(page);
  await expect(trashRow(page)).toContainText('1');
  await trashRow(page).click();
  await expect(trash(page)).toBeVisible();
  const today = new Date();
  const goes = new Date(today.getTime() + 30 * 86_400_000);
  const row = trash(page).getByRole('listitem').filter({ hasText: 'Old plans' });
  await expect(row).toContainText(`Deleted ${day(today)} · goes ${day(goes)}`);
  // Keyboard: Restore has the focus (with the ring); Tab reaches Delete now.
  const restore = row.getByRole('button', { name: 'Restore' });
  await expect(restore).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row.getByRole('button', { name: 'Delete now' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(restore).toBeFocused();
  const ring = await restore.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(ring).not.toBe('none');

  // Restore: the board and its card are back where they were.
  await page.keyboard.press('Enter');
  await expect(trash(page)).toContainText('Nothing in Trash');
  await page.keyboard.press('Escape');
  await expect(trash(page)).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('Old plans');
  expect(await boardPos(cards(page).first())).toEqual(before);
  await openBoardsMenu(page);
  await expect(boardsMenu(page).getByRole('menuitem', { name: 'Old plans' })).toBeVisible();
  await expect(trashRow(page)).toHaveCount(0);

  // Delete it again, then Delete now: asked first (Cancel focused), then gone for good.
  await boardsMenu(page).getByRole('button', { name: 'Delete board Old plans' }).click();
  await page.getByRole('alertdialog', { name: 'Delete “Old plans”?' }).getByRole('button', { name: 'Delete board' }).click();
  await openBoardsMenu(page);
  await trashRow(page).click();
  await trash(page).getByRole('button', { name: 'Delete now' }).click();
  const forGood = page.getByRole('alertdialog', { name: 'Delete “Old plans” for good?' });
  await expect(forGood).toContainText('This can’t be undone.');
  await expect(forGood.getByRole('button', { name: 'Cancel' })).toBeFocused();
  // Escape answers the question only: Trash stays open with the board still in it.
  await page.keyboard.press('Escape');
  await expect(forGood).toHaveCount(0);
  await expect(trash(page).getByRole('listitem')).toHaveCount(1);
  await trash(page).getByRole('button', { name: 'Delete now' }).click();
  await forGood.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(trash(page)).toContainText('Nothing in Trash');
  await trash(page).getByRole('button', { name: 'Close' }).click();
  await expect(trash(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Boards', exact: true })).toBeFocused();
  await openBoardsMenu(page);
  await expect(trashRow(page)).toHaveCount(0);
  await expect(boardsMenu(page).getByRole('menuitem', { name: 'Old plans' })).toHaveCount(0);
});

test('Trash is kept after a reload', async ({ page }) => {
  await openBoardsMenu(page);
  await boardsMenu(page).getByRole('menuitem', { name: 'New board' }).click();
  await boardName(page).fill('Spare');
  await openBoardsMenu(page);
  await boardsMenu(page).getByRole('button', { name: 'Delete board Spare' }).click();
  await page.getByRole('alertdialog', { name: 'Delete “Spare”?' }).getByRole('button', { name: 'Delete board' }).click();
  await page.waitForTimeout(400); // saved a moment after the last change
  await page.reload();
  await fontsLoaded(page);
  await openBoardsMenu(page);
  await trashRow(page).click();
  await expect(trash(page).getByRole('listitem')).toHaveCount(1);
  await expect(trash(page)).toContainText('Spare');
});
