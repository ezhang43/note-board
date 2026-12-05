import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, cards, clickEmpty, freshBoardEachTest, toggleCompleted } from './helpers';

freshBoardEachTest();

// Owner request (2026-12-05): "ctrl shift c should clean up". Ctrl+Shift+C (⌘+Shift+C on a Mac) does what the Arrange menu's
// Clean up does, on the open board, and never copies. With the Main checklist panel focused it cleans up that panel's list.

const items = (l: Locator) => l.getByLabel('Item text');
const texts = (l: Locator) => items(l).evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
const completed = (page: Page) => page.getByRole('complementary', { name: 'Completed' }).locator('.completed-text');
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });

/** A new checklist on the board with these items, the first ticked, the cursor left in the last one. */
async function listWith(page: Page, list: string[], ticked: number[] = [0]) {
  await add(page, 'Checklist');
  for (const [i, t] of list.entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(t);
  }
  const id = await page.locator('.card.selected').getAttribute('data-card-id');
  const card = page.locator(`[data-card-id="${id}"]`);
  for (const i of ticked) await card.getByLabel('Done').nth(i).click();
  return card;
}

test('Ctrl+Shift+C from the empty board moves the ticked items into Completed, as one undo step', async ({ page }) => {
  const list = await listWith(page, ['milk', 'bread'], [0]);
  await clickEmpty(page);
  await page.keyboard.press('Control+Shift+c');
  await expect.poll(() => texts(list)).toEqual(['bread']);
  await toggleCompleted(page);
  await expect(completed(page)).toHaveText(['milk']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(list)).toEqual(['milk', 'bread']);
});

test('the Command key works in place of Control', async ({ page }) => {
  const list = await listWith(page, ['milk', 'bread'], [0]);
  await clickEmpty(page);
  await page.keyboard.press('Meta+Shift+c');
  await expect.poll(() => texts(list)).toEqual(['bread']);
});

test('it also works while typing in a checklist item, and the cursor stays', async ({ page }) => {
  const list = await listWith(page, ['milk', 'bread'], [0]);
  await items(list).nth(1).click();
  await page.keyboard.press('Control+Shift+c');
  await expect.poll(() => texts(list)).toEqual(['bread']);
  // Nothing was typed by the keys, and the keyboard is still in the item.
  await expect(items(list).first()).toBeFocused();
  await page.keyboard.type('s');
  await expect.poll(() => texts(list)).toEqual(['breads']);
});

test('it also works while typing in a note', async ({ page }) => {
  const list = await listWith(page, ['milk', 'bread'], [0]);
  await add(page, 'Note');
  await page.keyboard.type('hello');
  await page.keyboard.press('Control+Shift+c');
  await expect.poll(() => texts(list)).toEqual(['bread']);
  // The note still has the cursor, so typing carries on in it.
  await page.keyboard.type('!');
  await expect(cards(page).filter({ hasText: 'hello!' })).toHaveCount(1);
});

test('the key press is taken over: the page does not act on it', async ({ page }) => {
  await listWith(page, ['milk', 'bread'], [0]);
  await clickEmpty(page);
  await page.evaluate(() => {
    (window as unknown as { seen: boolean[] }).seen = [];
    window.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() === 'c') (window as unknown as { seen: boolean[] }).seen.push(e.defaultPrevented);
    });
  });
  await page.keyboard.press('Control+Shift+c');
  await expect.poll(() => page.evaluate(() => (window as unknown as { seen: boolean[] }).seen)).toEqual([true]);
});

test('with nothing ticked nothing happens, and it is not an undo step', async ({ page }) => {
  const list = await listWith(page, ['milk', 'bread'], []);
  await clickEmpty(page);
  await page.keyboard.press('Control+Shift+c');
  await expect.poll(() => texts(list)).toEqual(['milk', 'bread']);
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Undo takes back the typing, not a Clean up that never happened.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await texts(list)).join()).not.toBe('milk,bread');
});

test('it never copies: Ctrl+Shift+C on a selected card leaves nothing to paste, and Ctrl+C still copies', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.press('Escape');
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press('Control+Shift+c');
  await page.keyboard.press('Control+v');
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(cards(page)).toHaveCount(2);
});

test('it never copies selected checklist items either', async ({ page }) => {
  const list = await listWith(page, ['a', 'b'], []);
  await items(list).first().click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+a');
  await expect(list.locator('.todo-item.picked')).toHaveCount(2);
  await page.keyboard.press('Control+Shift+c');
  await expect(list.locator('.todo-item.picked')).toHaveCount(2);
  // Nothing was copied, so pasting adds no items.
  await page.keyboard.press('Control+v');
  await expect.poll(() => texts(list)).toEqual(['a', 'b']);
});

test('with the Checklist panel focused it cleans up the panel list, not the board', async ({ page }) => {
  const board = await listWith(page, ['milk', 'bread'], [0]);
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.type('eggs');
  await page.keyboard.press('Enter');
  await page.keyboard.type('tea');
  await panel(page).getByRole('checkbox', { name: 'Done: eggs' }).click();
  await items(panel(page)).last().click();
  await page.keyboard.press('Control+Shift+c');
  await expect.poll(() => texts(panel(page))).toEqual(['tea']);
  // The board's own ticked item stays where it was.
  await expect.poll(() => texts(board)).toEqual(['milk', 'bread']);
  // One undo step on the panel's own history.
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(panel(page))).toEqual(['eggs', 'tea']);
});

test('the shortcuts list shows it', async ({ page }) => {
  await page.keyboard.press('?');
  await expect(page.getByText('Ctrl+Shift+C', { exact: true })).toBeVisible();
});
