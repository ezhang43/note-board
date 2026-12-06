import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

// The item bar in the Main checklist panel (job 390, owner on a phone: "for main checklist can it have the same
// keyboard as the boards checklist? should have the ability to indent forward and backwards as well"). Typing in
// a panel item shows the same eight buttons above the keyboard, and each acts on the panel's own list and undo.
// These run on a Chromium phone and (the "iphone" project) in Safari's engine on an iPhone.

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Item actions' });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const rows = (page: Page) => panel(page).getByLabel('Item text');
const texts = (page: Page) => rows(page).evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
const tap = (page: Page, name: string) => bar(page).getByRole('button', { name }).tap();
/** Which item text has the cursor (empty when none is in a text box). */
const typingIn = (page: Page) => page.evaluate(() => (document.activeElement instanceof HTMLTextAreaElement ? document.activeElement.value : ''));
/** How far in an item is set (the padding of its row). */
const depth = (page: Page, n: number) => panel(page).locator('[data-item-id]').nth(n).evaluate((el) => parseFloat(getComputedStyle(el as HTMLElement).paddingLeft) || 0);

async function openPanel(page: Page) {
  await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('dialog', { name: 'More' }).locator('.phone-tiles').getByRole('button', { name: 'Checklist', exact: true }).tap();
  await expect(panel(page)).toBeVisible();
  await rows(page).first().tap();
}

/** Opens the panel from ⋯ and types the items (the cursor ends in the last one). */
async function openWith(page: Page, list: string[]) {
  await openPanel(page);
  for (const [i, t] of list.entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(t);
  }
  await expect(bar(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await fontsLoaded(page);
});

test('on a phone the panel shows the same eight buttons above the keyboard, in front of the panel', async ({ page }) => {
  await openWith(page, ['one']);
  const names = await bar(page).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(names).toEqual(['Undo', 'Outdent', 'Indent', 'Move up', 'Move down', 'Tick', 'Delete item', 'Done typing']);
  // In front of the panel (not hidden behind it): the middle of each button reaches that button.
  for (const b of await bar(page).getByRole('button').all()) {
    const r = (await b.boundingBox())!;
    const hit = await b.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x: r.x + r.width / 2, y: r.y + r.height / 2 });
    expect(hit).toBe(true);
  }
});

test('on a phone Done puts the cursor away from a panel item and the bar goes', async ({ page }) => {
  await openWith(page, ['one', 'two']);
  await tap(page, 'Done typing');
  await expect(bar(page)).toBeHidden();
  expect(await typingIn(page)).toBe('');
  expect(await texts(page)).toEqual(['one', 'two']);
});

test('on a phone Indent and Outdent nest the panel item under the one above, and back, with the cursor kept', async ({ page }) => {
  await openWith(page, ['one', 'two']);
  expect(await depth(page, 1)).toBe(0);
  await tap(page, 'Indent');
  await expect.poll(() => depth(page, 1)).toBeGreaterThan(0);
  expect(await typingIn(page)).toBe('two');
  await expect(bar(page)).toBeVisible();
  await tap(page, 'Outdent');
  await expect.poll(() => depth(page, 1)).toBe(0);
  expect(await typingIn(page)).toBe('two');
});

test('on a phone Move up and Move down reorder the panel list and keep the cursor in the item', async ({ page }) => {
  await openWith(page, ['one', 'two', 'three']);
  await tap(page, 'Move up');
  await expect.poll(() => texts(page)).toEqual(['one', 'three', 'two']);
  await tap(page, 'Move up');
  await expect.poll(() => texts(page)).toEqual(['three', 'one', 'two']);
  await tap(page, 'Move down');
  await expect.poll(() => texts(page)).toEqual(['one', 'three', 'two']);
  expect(await typingIn(page)).toBe('three');
  await expect(bar(page)).toBeVisible();
});

test('on a phone Tick ticks and unticks the panel item, with the cursor kept', async ({ page }) => {
  await openWith(page, ['one', 'two']);
  await rows(page).first().tap();
  await tap(page, 'Tick');
  await expect(panel(page).getByRole('checkbox', { name: 'Done: one' })).toBeChecked();
  expect(await typingIn(page)).toBe('one');
  await tap(page, 'Tick');
  await expect(panel(page).getByRole('checkbox', { name: 'Done: one' })).not.toBeChecked();
  expect(await typingIn(page)).toBe('one');
  await expect(bar(page)).toBeVisible();
});

test('on a phone Delete removes the panel item and Undo brings it back, on the panel board and not the open board', async ({ page }) => {
  await openWith(page, ['one', 'two', 'three']);
  await tap(page, 'Delete item');
  await expect.poll(() => texts(page)).toEqual(['one', 'two']);
  await expect.poll(() => typingIn(page)).toBe('two');
  await expect(bar(page)).toBeVisible();
  // The open board has nothing to undo, yet the bar's Undo works here: it acts on the panel's own board.
  await expect(bar(page).getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled', 'true');
  await tap(page, 'Undo');
  await expect.poll(() => texts(page)).toEqual(['one', 'two', 'three']);
  expect(await typingIn(page)).not.toBe('');
  await expect(bar(page)).toBeVisible();
});

test('on a phone the bar shows from the first letter typed in an empty panel', async ({ page }) => {
  await openPanel(page);
  await page.keyboard.type('a');
  await expect(bar(page)).toBeVisible();
  expect(await texts(page)).toEqual(['a']);
});

test('on a phone the item being typed in stays above the bar in a long panel list', async ({ page }) => {
  await openWith(page, Array.from({ length: 30 }, (_, i) => `item ${i + 1}`));
  const field = rows(page).last();
  await expect(field).toBeFocused();
  const f = (await field.boundingBox())!;
  const b = (await bar(page).boundingBox())!;
  expect(f.y + f.height).toBeLessThanOrEqual(b.y + 1);
  // Moving up through the list keeps the item above the bar too (the cursor can land low in the panel).
  await tap(page, 'Move down');
  const g = (await rows(page).last().boundingBox())!;
  expect(g.y + g.height).toBeLessThanOrEqual(b.y + 1);
});

// Safari on an iPhone sends no click after a cancelled pointerdown, so the bar's buttons act on the touchend (as the
// tick box does); a board checklist's bar is checked here too, as the same code serves both.
test('on a phone a tap on a bar button works in a board checklist too, once', async ({ page }) => {
  await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'Add', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Checklist' }).tap();
  await page.keyboard.press('Enter');
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  const card = page.locator('[data-card-id]').first();
  await tap(page, 'Tick');
  await expect(card.getByRole('checkbox', { name: 'Done: two' })).toBeChecked();
  await tap(page, 'Tick');
  await expect(card.getByRole('checkbox', { name: 'Done: two' })).not.toBeChecked();
  await tap(page, 'Delete item');
  await expect(card.getByLabel('Item text')).toHaveCount(1);
});
