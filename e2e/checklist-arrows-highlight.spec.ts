import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, freshBoardEachTest } from './helpers';

// Up / Down with checklist items highlighted (owner request, 2026-12-26: "when highlighting more than one checklist item,
// and I press the up or down arrow, the cursor is gone and it moves the entire window up or down on the master checklist").

freshBoardEachTest();
test.use({ viewport: { width: 1280, height: 600 } });

const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const items = (l: Locator) => l.getByLabel('Item text');
const picked = (l: Locator) => l.locator('.todo-item.picked');
/** What the cursor is in and where, and whether that box can be seen. */
const cursor = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) return null;
    const r = el.getBoundingClientRect();
    return { text: el.value, at: el.selectionStart, seen: [r.top + 2, r.bottom - 2].every((y) => document.elementFromPoint(r.left + 5, y) === el) };
  });

async function typeItems(page: Page, n: number) {
  for (let i = 1; i <= n; i++) {
    if (i > 1) await page.keyboard.press('Enter');
    await page.keyboard.type(`item ${i}`);
  }
}
async function openPanel(page: Page, n: number) {
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  await expect(panel(page)).toBeVisible();
  await typeItems(page, n);
}
/** Highlights from one item to another by dragging over their text. */
async function highlight(page: Page, list: Locator, from: number, to: number) {
  const a = (await items(list).nth(from).boundingBox())!;
  const b = (await items(list).nth(to).boundingBox())!;
  await page.mouse.move(a.x + 20, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(picked(list)).toHaveCount(Math.abs(to - from) + 1);
}

test('in the Checklist panel ↓ goes to the item below the highlight and ↑ to the one above; the panel stays put', async ({ page }) => {
  await openPanel(page, 30);
  const top = (y?: number) => panel(page).evaluate((el, y) => (y === undefined ? el.scrollTop : (el.scrollTop = y)), y);
  await top(0);
  await highlight(page, panel(page), 2, 4);
  await page.keyboard.press('ArrowDown');
  await expect(picked(panel(page))).toHaveCount(0);
  expect(await cursor(page)).toEqual({ text: 'item 6', at: 0, seen: true });
  await page.keyboard.press('ArrowDown');
  expect(await cursor(page)).toMatchObject({ text: 'item 7' });

  await highlight(page, panel(page), 4, 2); // dragged upwards: the same two ends
  await page.keyboard.press('ArrowUp');
  expect(await cursor(page)).toEqual({ text: 'item 2', at: 6, seen: true });
  expect(await top()).toBe(0);
});

test('with every item highlighted the cursor stays in the list: ↑ the start of the first item, ↓ the end of the last', async ({ page }) => {
  await openPanel(page, 3);
  for (const [key, text, at] of [['ArrowUp', 'item 1', 0], ['ArrowDown', 'item 3', 6]] as const) {
    await items(panel(page)).nth(1).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+a');
    await expect(picked(panel(page))).toHaveCount(3);
    await page.keyboard.press(key);
    await expect(picked(panel(page))).toHaveCount(0);
    expect(await cursor(page)).toMatchObject({ text, at });
  }
});

test('the panel follows the cursor as the arrows take it past what shows', async ({ page }) => {
  await openPanel(page, 30);
  for (let i = 0; i < 27; i++) await page.keyboard.press('ArrowUp');
  expect(await cursor(page)).toMatchObject({ text: 'item 3', seen: true });
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowDown');
  expect(await cursor(page)).toMatchObject({ text: 'item 28', seen: true });
});

test('a list on the board does the same, and the board does not move', async ({ page }) => {
  await add(page, 'Checklist');
  await typeItems(page, 5);
  const list = page.locator('.canvas [data-card-id]').first();
  await highlight(page, list, 1, 2);
  const before = await list.boundingBox();
  await page.keyboard.press('ArrowDown');
  expect(await cursor(page)).toMatchObject({ text: 'item 4', at: 0 });
  await highlight(page, list, 1, 2);
  await page.keyboard.press('ArrowUp');
  expect(await cursor(page)).toMatchObject({ text: 'item 1', at: 6 });
  await expect(picked(list)).toHaveCount(0);
  expect(await list.boundingBox()).toEqual(before);
});
