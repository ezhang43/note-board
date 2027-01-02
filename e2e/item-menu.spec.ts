import { expect, test, type Page } from '@playwright/test';
import { add, freshBoardEachTest } from './helpers';

// Idea #29 (owner, "all 3"): a checklist item's menu sorts its level and copies it to the Main checklist.

const list = (page: Page) => page.locator('.card.loose [data-item-id]');
const words = (page: Page) => page.locator('.card.loose').getByLabel('Item text');
const menu = (page: Page) => page.getByRole('menu', { name: 'Item' });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });

async function fruit(page: Page) {
  await add(page, 'Checklist');
  await page.keyboard.type('pear');
  await page.keyboard.press('Enter');
  await page.keyboard.type('apple');
  await page.keyboard.press('Enter');
  await page.keyboard.type('fig');
}

async function openMenu(page: Page, n: number) {
  await list(page).nth(n).hover();
  await list(page).nth(n).getByRole('button', { name: 'Drag item' }).click();
}

async function values(page: Page) {
  return words(page).evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
}

freshBoardEachTest();

test('clicking an item’s dots opens its menu; Sort A to Z sorts once and Ctrl+Z puts it back', async ({ page }) => {
  await fruit(page);
  await openMenu(page, 0);
  await menu(page).getByRole('menuitem', { name: 'Sort A to Z' }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(() => values(page)).toEqual(['apple', 'fig', 'pear']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => values(page)).toEqual(['pear', 'apple', 'fig']);
});

test('Sort ticked last moves ticked items to the bottom', async ({ page }) => {
  await fruit(page);
  await list(page).nth(0).getByRole('checkbox').check();
  await openMenu(page, 1);
  await menu(page).getByRole('menuitem', { name: 'Sort ticked last' }).click();
  await expect.poll(() => values(page)).toEqual(['apple', 'fig', 'pear']);
});

test('Copy to Main checklist leaves the item and adds it to the panel’s list', async ({ page }) => {
  await fruit(page);
  await openMenu(page, 1);
  await menu(page).getByRole('menuitem', { name: 'Copy to Main checklist' }).click();
  await expect(page.getByText('Copied to your Main checklist')).toBeVisible();
  await expect.poll(() => values(page)).toEqual(['pear', 'apple', 'fig']);
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  await expect(panel(page).getByLabel('Item text').first()).toHaveValue('apple');
});

test('inside the Main checklist the menu sorts, with no Copy to Main checklist', async ({ page }) => {
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  await page.keyboard.type('b');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a');
  const row = panel(page).locator('[data-item-id]').first();
  await row.hover();
  await row.getByRole('button', { name: 'Drag item' }).click();
  await expect(menu(page).getByRole('menuitem', { name: 'Copy to Main checklist' })).toHaveCount(0);
  await menu(page).getByRole('menuitem', { name: 'Sort A to Z' }).click();
  await expect(panel(page).getByLabel('Item text').first()).toHaveValue('a');
});

test('Ctrl+. opens the menu from the keyboard; Escape closes it and gives the cursor back', async ({ page }) => {
  await fruit(page);
  await page.keyboard.press('Control+.');
  await expect(menu(page).getByRole('menuitem', { name: 'Sort A to Z' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu(page).getByRole('menuitem', { name: 'Sort ticked last' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(words(page).nth(2)).toBeFocused();
});

test('sorting from the keyboard keeps the cursor in the item', async ({ page }) => {
  await fruit(page);
  await words(page).nth(0).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+.');
  await menu(page).getByRole('menuitem', { name: 'Sort A to Z' }).click();
  await expect(words(page).nth(2)).toBeFocused();
  await page.keyboard.type('s');
  await expect.poll(() => values(page)).toEqual(['apple', 'fig', 'pears']);
});

test('Delete after closing the menu from the dots leaves the item', async ({ page }) => {
  await fruit(page);
  await openMenu(page, 0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  await expect.poll(() => values(page)).toEqual(['pear', 'apple', 'fig']);
});

test('dragging by the dots still moves the item and opens no menu', async ({ page }) => {
  await fruit(page);
  await list(page).nth(0).hover();
  const grip = (await list(page).nth(0).getByRole('button', { name: 'Drag item' }).boundingBox())!;
  const below = (await list(page).nth(2).boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(below.x + 20, below.y + below.height - 3, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => values(page)).toEqual(['apple', 'fig', 'pear']);
  await expect(menu(page)).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('tapping the dots of the item being typed in opens the same menu', async ({ page }) => {
    await page.getByRole('button', { name: 'Checklist', exact: true }).first().tap();
    await panel(page).getByLabel('Item text').tap();
    await page.keyboard.type('b');
    await page.keyboard.press('Enter');
    await page.keyboard.type('a');
    await panel(page).locator('[data-item-id]').nth(1).getByRole('button', { name: 'Drag item' }).tap();
    await menu(page).getByRole('menuitem', { name: 'Sort A to Z' }).tap();
    await expect(panel(page).getByLabel('Item text').first()).toHaveValue('a');
  });
});
