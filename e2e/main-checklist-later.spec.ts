import { expect, test, type Locator, type Page } from '@playwright/test';
import { fontsLoaded, freshBoardEachTest, toggleCompleted } from './helpers';

freshBoardEachTest();

const button = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const laterSection = (page: Page) => panel(page).getByRole('region', { name: 'Later', exact: true });
const laterHead = (page: Page) => laterSection(page).getByRole('button', { name: /Later/ });
const mainSheet = (page: Page) => panel(page).locator('.checklist-sheet').first();
const items = (l: Locator) => l.getByLabel('Item text');
const texts = (l: Locator) => items(l).evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
const box = async (l: Locator) => (await l.boundingBox())!;

async function openWith(page: Page, list: string[]) {
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  for (const [i, t] of list.entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(t);
  }
}

test('Later section sits below the last bullet, saves items, stays hidden, and collapses/expands', async ({ page }) => {
  await openWith(page, ['first task', 'last bullet']);
  await expect(laterSection(page)).toBeVisible();
  await expect(laterHead(page)).toHaveAttribute('aria-expanded', 'true');

  // Later sits below the last bullet of the main checklist.
  const lastBullet = await box(mainSheet(page).locator('[data-item-id]').last());
  const head = await box(laterHead(page));
  expect(head.y).toBeGreaterThanOrEqual(lastBullet.y + lastBullet.height);

  // Typing into the empty Later section starts it and saves items.
  await laterSection(page).getByLabel('Add a later item').click();
  await page.keyboard.type('someday task');
  await page.keyboard.press('Enter');
  await page.keyboard.type('another later');
  expect(await texts(mainSheet(page))).toEqual(['first task', 'last bullet']);
  expect(await texts(laterSection(page))).toEqual(['someday task', 'another later']);

  // Separate done counts: header shows main list only; Later shows its own count beside "Later".
  await mainSheet(page).locator('[data-item-id]').first().getByLabel('Done').click();
  await expect(panel(page).locator('.history-head').getByLabel('1 of 2 done')).toBeVisible();
  await expect(laterHead(page).getByLabel('0 of 2 done')).toBeVisible();

  await laterSection(page).locator('[data-item-id]').first().getByLabel('Done').click();
  await expect(panel(page).locator('.history-head').getByLabel('1 of 2 done')).toBeVisible();
  await expect(laterHead(page).getByLabel('1 of 2 done')).toBeVisible();

  // Board stays hidden from the Boards menu.
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: /Main checklist/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Collapsing Later hides its items and persists across reload.
  await laterHead(page).click();
  await expect(laterHead(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(items(laterSection(page))).toHaveCount(0);

  await page.reload();
  await fontsLoaded(page);
  await button(page).click();
  await expect(laterHead(page)).toHaveAttribute('aria-expanded', 'false');
  await laterHead(page).click();
  await expect(laterHead(page)).toHaveAttribute('aria-expanded', 'true');
  expect(await texts(laterSection(page))).toEqual(['someday task', 'another later']);
});

test('dragging an item from the main checklist into empty Later moves it there, and back', async ({ page }) => {
  await openWith(page, ['stay here', 'do later']);
  const row = mainSheet(page).locator('[data-item-id]').nth(1);
  await row.hover();
  const grip = await box(row.getByRole('button', { name: 'Drag item' }));
  const target = await box(laterSection(page).getByLabel('Add a later item'));

  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 20, target.y + target.height / 2, { steps: 10 });
  await page.mouse.up();

  await expect.poll(() => texts(mainSheet(page))).toEqual(['stay here']);
  await expect.poll(() => texts(laterSection(page))).toEqual(['do later']);

  // Drag it back into the main checklist.
  const laterRow = laterSection(page).locator('[data-item-id]').first();
  await laterRow.hover();
  const laterGrip = await box(laterRow.getByRole('button', { name: 'Drag item' }));
  const mainRow = await box(mainSheet(page).locator('[data-item-id]').first());

  await page.mouse.move(laterGrip.x + laterGrip.width / 2, laterGrip.y + laterGrip.height / 2);
  await page.mouse.down();
  await page.mouse.move(mainRow.x + 12, mainRow.y + mainRow.height * 0.8, { steps: 10 });
  await page.mouse.up();

  await expect.poll(() => texts(mainSheet(page))).toEqual(['stay here', 'do later']);
  await expect(laterSection(page).getByLabel('Add a later item')).toBeVisible();
});

test('Clean up in the panel keeps the one sub-item that is not ticked, under its parent (owner request, 2026-12-26)', async ({ page }) => {
  await openWith(page, ['trip', 'pack']);
  await page.keyboard.press('Tab');
  for (const text of ['book hotel', 'buy tickets']) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(text);
  }
  const tick = (i: number) => mainSheet(page).getByRole('checkbox').nth(i);
  for (const i of [1, 3, 0]) await tick(i).click(); // all but "book hotel"
  await panel(page).getByRole('button', { name: 'Clean up' }).click();
  await expect.poll(() => texts(mainSheet(page))).toEqual(['trip', 'book hotel']);
  await expect(tick(0)).toBeChecked();
  await expect(tick(1)).not.toBeChecked();
  await expect(panel(page).getByRole('button', { name: 'Clean up' })).toHaveCount(0); // nothing left for it to move
});

test('Clean up clears ticked items from both main and Later, and unticking restores each to its section', async ({ page }) => {
  await openWith(page, ['keep main', 'done main']);
  await laterSection(page).getByLabel('Add a later item').click();
  await page.keyboard.type('keep later');
  await page.keyboard.press('Enter');
  await page.keyboard.type('done later');

  await mainSheet(page).locator('[data-item-id]').nth(1).getByLabel('Done').click();
  await laterSection(page).locator('[data-item-id]').nth(1).getByLabel('Done').click();

  await panel(page).getByRole('button', { name: 'Clean up' }).click();
  await expect.poll(() => texts(mainSheet(page))).toEqual(['keep main']);
  await expect.poll(() => texts(laterSection(page))).toEqual(['keep later']);

  await toggleCompleted(page);
  const done = page.getByRole('complementary', { name: 'Completed', exact: true });
  await expect(done.locator('.completed-entry', { hasText: 'done main' }).locator('.completed-from')).toHaveText('Checklist');
  await expect(done.locator('.completed-entry', { hasText: 'done later' }).locator('.completed-from')).toHaveText('Later');

  await done.getByRole('checkbox', { name: 'Send "done later" back to Later' }).click();
  await expect.poll(() => texts(laterSection(page))).toEqual(['keep later', 'done later']);
  await expect.poll(() => texts(mainSheet(page))).toEqual(['keep main']);
});
