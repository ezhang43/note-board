import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, clickEmpty, dragBy, fontsLoaded, freshBoardEachTest, toggleCompleted, toggleHistory } from './helpers';

// The main checklist (owner request, 2026-11-12): one checklist, the same on every board, in the only panel on
// the LEFT, opened from "Checklist" in the bottom pill (a tile in ⋯ on a phone). It can stay open beside the
// Journal, Habits, the calendar or any panel on the right. Its list is kept on a hidden board of its own, so it
// has every checklist feature and its own undo, and the open board is never touched by it.

freshBoardEachTest();

const dock = (page: Page) => page.locator('.corner-controls');
const button = (page: Page) => dock(page).getByRole('button', { name: 'Checklist', exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const journal = (page: Page) => page.getByRole('complementary', { name: 'Journal' });
const handle = (page: Page) => page.getByRole('separator', { name: 'Resize checklist' });
const boardCards = (page: Page) => page.locator('.canvas [data-card-id]');
const items = (l: Locator) => l.getByLabel('Item text');
const texts = (l: Locator) => items(l).evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
const box = async (l: Locator) => (await l.boundingBox())!;

/** Opens the panel and types its items (the cursor starts in its last item). */
async function openWith(page: Page, list: string[]) {
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  for (const [i, t] of list.entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(t);
  }
}

/**
 * Owner, 2026-11-21 ("everything is indented too far to the left"): with a parent's fold arrow showing, the arrow
 * starts at least as far from the panel's left edge as its title does, and the tick boxes further in still.
 */
async function expectInset(page: Page) {
  await page.keyboard.type('Groceries');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('milk');
  await page.keyboard.press('Enter');
  await page.keyboard.type('eggs');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('Call the bank');
  const left = (await box(panel(page))).x;
  const title = (await box(panel(page).getByRole('heading', { name: 'Checklist' }))).x - left;
  expect(title).toBeGreaterThanOrEqual(12);
  const arrow = (await box(panel(page).locator('.item-fold svg'))).x - left;
  expect(arrow).toBeGreaterThanOrEqual(title - 0.5);
  const ticks = await panel(page).getByRole('checkbox').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x));
  for (const x of ticks) expect(x - left).toBeGreaterThan(arrow);
  // A sub-item stays one 32px step further in.
  expect(Math.round(ticks[1] - ticks[0])).toBe(32);
}

async function noteOnBoard(page: Page, text: string) {
  await add(page, 'Note');
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}

test('Checklist opens on the left, 420px wide; its items are kept, on every board, and it is not in the Boards menu', async ({ page }) => {
  await noteOnBoard(page, 'on home');
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  const r = await box(panel(page));
  expect(r.x).toBe(0);
  expect(r.width).toBe(420);
  // The cursor is in its (first, empty) item, ready to type.
  await expect(items(panel(page)).first()).toBeFocused();
  await page.keyboard.type('buy stamps');
  await page.keyboard.press('Enter');
  await page.keyboard.type('call the bank');
  expect(await texts(panel(page))).toEqual(['buy stamps', 'call the bank']);
  // The board you are on is as it was.
  await expect(boardCards(page)).toHaveCount(1);
  await expect(boardCards(page)).toContainText('on home');
  // The corner controls move clear of it.
  expect((await box(dock(page))).x).toBeGreaterThanOrEqual(420);
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Boards' });
  await expect(menu.getByRole('menuitem', { name: /Main checklist/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await panel(page).getByRole('button', { name: 'Close checklist' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  // Saved: after a reload it opens with the same items.
  await page.reload();
  await fontsLoaded(page);
  await button(page).click();
  expect(await texts(panel(page))).toEqual(['buy stamps', 'call the bank']);
  await expect(boardCards(page)).toHaveCount(1);
});

test('the list sits inset from the panel edge: the fold arrow and tick boxes no closer to it than the title', async ({ page }) => {
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await expectInset(page);
});

test('in the bottom pill Checklist comes right after Search and Timer, in sight order and in Tab order', async ({ page }) => {
  await page.goto(`/?demo-user=Chk${Math.random().toString(36).slice(2, 8)}`);
  await fontsLoaded(page);
  const names = ['Search', 'Focus timer', 'Checklist', 'Google Calendar', 'Journal', 'Habits'];
  const pill = dock(page).locator('.dock-tools button');
  // Left to right on screen...
  const seen = await pill.evaluateAll((els) =>
    els
      .map((el) => ({ name: el.getAttribute('aria-label') ?? '', x: el.getBoundingClientRect().x }))
      .sort((a, b) => a.x - b.x)
      .map((b) => b.name),
  );
  expect(seen).toEqual(names);
  // ...and the keyboard walks the same way.
  await dock(page).getByRole('button', { name: 'Search', exact: true }).focus();
  for (const name of names.slice(1)) {
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveAttribute('aria-label', name);
  }
});

test('open beside the Journal: Checklist on the left, Journal on the right; Escape closes one panel at a time', async ({ page }) => {
  await openWith(page, ['one']);
  await dock(page).getByRole('button', { name: 'Journal', exact: true }).click();
  await expect(journal(page)).toBeVisible();
  await expect(panel(page)).toBeVisible();
  const left = await box(panel(page));
  const right = await box(journal(page));
  expect(left.x).toBe(0);
  expect(Math.round(right.x + right.width)).toBe(1440);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  // Escape in the Journal closes the Journal only.
  await journal(page).getByRole('heading').first().click();
  await page.keyboard.press('Escape');
  await expect(journal(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  // Escape in the Checklist (not while typing) closes it.
  await panel(page).getByRole('heading', { name: 'Checklist' }).click();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
});

test('open beside the calendar, on a signed-in account', async ({ page }) => {
  await page.goto(`/?demo-user=Chk${Math.random().toString(36).slice(2, 8)}`);
  await fontsLoaded(page);
  await openWith(page, ['synced item']);
  await dock(page).getByRole('button', { name: 'Google Calendar' }).click();
  const cal = page.getByRole('complementary', { name: 'Google Calendar' });
  await expect(cal).toBeVisible();
  await expect(panel(page)).toBeVisible();
  expect((await box(panel(page))).x).toBe(0);
  expect(await texts(panel(page))).toEqual(['synced item']);
});

test('the strip on its right edge resizes it, gives way to a panel on the right, and the width is remembered', async ({ page }) => {
  await openWith(page, ['a']);
  await expect(handle(page)).toBeVisible();
  const h = await box(handle(page));
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(600, h.y + 200, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await box(panel(page))).width).toBe(600);
  // The keyboard: Right widens it, Left narrows it, 20px a press.
  await handle(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await box(panel(page))).width).toBe(620);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await box(panel(page))).width).toBe(600);
  // With the Journal (420) open on the right, 300px of board stays between them.
  await dock(page).getByRole('button', { name: 'Journal', exact: true }).click();
  await handle(page).focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await box(panel(page))).width).toBe(1440 - 300 - 420);
  // The strip says the width it shows, and stops there: presses past the room change nothing unseen.
  await expect(handle(page)).toHaveAttribute('aria-valuenow', String(1440 - 300 - 420));
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await box(panel(page))).width).toBe(1440 - 300 - 420 - 20);
  await dock(page).getByRole('button', { name: 'Journal', exact: true }).click();
  await expect.poll(async () => (await box(panel(page))).width).toBe(700);
  await page.reload();
  await fontsLoaded(page);
  await button(page).click();
  await expect.poll(async () => (await box(panel(page))).width).toBe(700);
  await handle(page).dblclick();
  await expect.poll(async () => (await box(panel(page))).width).toBe(420);
});

/** A list on the board with "board item" cleaned up, and the Checklist panel with "milk" cleaned up from bread, milk, eggs. */
async function cleanedUpBoth(page: Page) {
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.press('Tab');
  await page.keyboard.type('board item');
  const boardList = boardCards(page).first();
  await boardList.locator('[data-item-id]').first().getByLabel('Done').click();
  await boardList.getByRole('button', { name: 'Clean up' }).click();

  await openWith(page, ['bread', 'milk', 'eggs']);
  await expect(panel(page).getByLabel('2 of 3 done')).toHaveCount(0);
  await panel(page).locator('[data-item-id]').nth(1).getByLabel('Done').click();
  await expect(panel(page).getByLabel('1 of 3 done')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Clean up' }).click();
  expect(await texts(panel(page))).toEqual(['bread', 'eggs']);
}
const completed = (page: Page) => page.getByRole('complementary', { name: 'Completed', exact: true });

test('ticking and Clean up work as on a card; the board’s Completed panel shows them with the board’s own, marked “Checklist”', async ({ page }) => {
  await cleanedUpBoth(page);
  // The panel has no Completed button of its own any more (owner, 2026-11-13).
  await expect(panel(page).getByRole('button', { name: 'Completed', exact: true })).toHaveCount(0);
  await toggleCompleted(page);
  const done = completed(page);
  await expect(done).toContainText('board item');
  await expect(done).toContainText('milk');
  await expect(panel(page)).toBeVisible();
  // One date group holds both, and the checklist's item says where it came from.
  await expect(done.locator('.completed-day')).toHaveCount(1);
  await expect(done.locator('.completed-entry', { hasText: 'milk' }).locator('.completed-from')).toHaveText('Checklist');
  // Unticking there sends it back to the end of the panel's list, as on a card; the board's stays.
  await done.getByRole('checkbox', { name: 'Send "milk" back to Checklist' }).click();
  await expect.poll(() => texts(panel(page))).toEqual(['bread', 'eggs', 'milk']);
  await expect(done).not.toContainText('milk');
  await expect(done).toContainText('board item');
  // Ctrl+Z straight after, still in the Completed panel, takes it back out of the checklist; Ctrl+Y sends it back again.
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(panel(page))).toEqual(['bread', 'eggs']);
  await expect(done).toContainText('milk');
  await expect(done).toContainText('board item');
  await expect(boardCards(page).first()).not.toContainText('board item');
  await page.keyboard.press('Control+y');
  await expect.poll(() => texts(panel(page))).toEqual(['bread', 'eggs', 'milk']);
  // A second Ctrl+Z there, after a board item's untick, takes back the board's untick first.
  await done.getByRole('checkbox', { name: /Send "board item" back/ }).click();
  await expect.poll(() => texts(boardCards(page).first())).toContain('board item');
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(boardCards(page).first())).not.toContain('board item');
  expect(await texts(panel(page))).toEqual(['bread', 'eggs', 'milk']);
});

test('Ctrl+Z in the Completed panel takes back its unticks newest first, also after the board tidies, then does nothing', async ({ page }) => {
  await cleanedUpBoth(page);
  // A note just under the board's list: when the list grows back, the note is moved out of its way (outside undo).
  await noteOnBoard(page, 'below');
  const list = boardCards(page).first();
  const note = boardCards(page).filter({ hasText: 'below' });
  // As short as its items (a new list starts at least 160 tall), so taking one back makes it grow.
  await list.getByRole('button', { name: 'Resize card', exact: true }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
  const l = await box(list);
  const n = await box(note);
  await dragBy(page, note, l.x - n.x, l.y + l.height + 4 - n.y);
  await toggleCompleted(page);
  const done = completed(page);
  await done.getByRole('checkbox', { name: 'Send "milk" back to Checklist' }).click();
  await expect.poll(() => texts(panel(page))).toEqual(['bread', 'eggs', 'milk']);
  const noteAt = (await box(note)).y;
  await done.getByRole('checkbox', { name: /Send "board item" back/ }).click();
  await expect.poll(() => texts(list)).toContain('board item');
  await expect.poll(async () => (await box(note)).y).toBeGreaterThan(noteAt); // the tidy moved it
  // The board's untick is the newest: Ctrl+Z takes it back first, then the checklist's.
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(list)).not.toContain('board item');
  expect(await texts(panel(page))).toEqual(['bread', 'eggs', 'milk']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(panel(page))).toEqual(['bread', 'eggs']);
  // Nothing more of the panel's: Ctrl+Z there leaves the board as it is (its Clean up and the note stay).
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('announcer')).toHaveText(/Nothing to undo here/);
  await expect(done).toContainText('board item');
  await expect(note).toContainText('below');
});

test('undo in the panel steps its own list only; undo on the board leaves the panel as it is', async ({ page }) => {
  await noteOnBoard(page, 'keep me');
  await openWith(page, ['first']);
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(panel(page))).not.toContain('second');
  await expect(boardCards(page)).toHaveCount(1);
  await expect(boardCards(page)).toContainText('keep me');
  await page.keyboard.press('Control+y');
  await expect.poll(() => texts(panel(page))).toContain('second');
  // On the board, Ctrl+Z undoes the board: the note goes, the panel keeps its items.
  // Empty board, clear of the panel (the usual empty spot, bottom left, is under it).
  await page.mouse.click(1000, 820);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(boardCards(page)).toHaveCount(0);
  await expect.poll(() => texts(panel(page))).toEqual(['first', 'second']);
});

test('no key or drag in the panel changes the board: Backspace with a board block selected, items dragged out', async ({ page }) => {
  await noteOnBoard(page, 'precious');
  await boardCards(page).first().click({ position: { x: 8, y: 8 } });
  await openWith(page, ['a', 'b']);
  // Focus on the panel itself, not typing: Backspace and Delete never reach the selected note.
  await panel(page).getByRole('heading', { name: 'Checklist' }).click();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  await expect(boardCards(page)).toHaveCount(1);
  await expect(boardCards(page)).toContainText('precious');
  // An item dragged out of the panel onto the board stays in the panel; the board gets nothing.
  const row = panel(page).locator('[data-item-id]').first();
  await row.hover();
  const r = await box(row.getByRole('button', { name: 'Drag item' }));
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + 60, r.y + 40, { steps: 4 });
  await expect(page.getByTestId('item-ghost')).toHaveCount(1);
  await page.mouse.move(900, 500, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => texts(panel(page))).toEqual(['a', 'b']);
  await expect(boardCards(page)).toHaveCount(1);
  // Items selected in the panel and deleted come back with the panel's undo.
  await items(panel(page)).first().click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await texts(panel(page))).join('')).toBe('');
  await expect(boardCards(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(panel(page))).toEqual(['a', 'b']);
});

test('dragging in the Checklist panel (selecting up-left or dragging items) never pans the main board', async ({ page }) => {
  await noteOnBoard(page, 'stay put');
  await openWith(page, ['alpha item', 'beta item', 'gamma item', 'delta item']);
  const canvas = page.getByTestId('canvas');
  const pan = async () => ({
    x: Number(await canvas.getAttribute('data-pan-x')),
    y: Number(await canvas.getAttribute('data-pan-y')),
  });
  const before = await pan();

  // Press in the fourth item (away from the screen edges) and drag up-left to the top-left corner of the panel.
  const rows = panel(page).locator('[data-item-id]');
  const fourth = await box(items(panel(page)).nth(3));
  await page.mouse.move(fourth.x + 120, fourth.y + fourth.height / 2);
  await page.mouse.down();
  await page.mouse.move(8, 60, { steps: 10 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  expect(await pan()).toEqual(before);

  // Drag up-left within the first item's text to the top-left corner.
  const first = await box(items(panel(page)).first());
  await page.mouse.move(first.x + 120, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(8, 60, { steps: 10 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  expect(await pan()).toEqual(before);

  // Drag an item by its grip up-left to the top-left corner of the panel.
  await rows.nth(2).hover();
  const grip = await box(rows.nth(2).getByRole('button', { name: 'Drag item' }));
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 40, grip.y - 20, { steps: 4 });
  await page.mouse.move(8, 60, { steps: 10 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  expect(await pan()).toEqual(before);
});

test('highlighting text up-left inside one item of a board checklist does not pan the board', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.press('Tab');
  await page.keyboard.type('highlight only this line');
  const canvas = page.getByTestId('canvas');
  const pan = async () => ({
    x: Number(await canvas.getAttribute('data-pan-x')),
    y: Number(await canvas.getAttribute('data-pan-y')),
  });
  const before = await pan();

  const item = await box(items(boardCards(page).first()).first());
  await page.mouse.move(item.x + item.width - 10, item.y + item.height / 2);
  await page.mouse.down();
  await page.mouse.move(8, 60, { steps: 10 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  expect(await pan()).toEqual(before);
});

test('an item dragged from a list on the board and let go over the panel stays in its list', async ({ page }) => {
  await page.mouse.click(1000, 820);
  await add(page, 'Checklist');
  await page.keyboard.press('Tab');
  await page.keyboard.type('stay here');
  await openWith(page, ['panel item']);
  const boardList = boardCards(page).first();
  const r = await box(boardList.locator('[data-item-id]').first());
  await page.mouse.move(r.x + 4, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x - 40, r.y + 30, { steps: 4 });
  await page.mouse.move(200, 300, { steps: 8 });
  await page.mouse.up();
  expect(await texts(boardList)).toEqual(['stay here']);
  expect(await texts(panel(page))).toEqual(['panel item']);
});

test('Completed, open beside the Checklist panel, closes with one press of its ×, and with one Escape', async ({ page }) => {
  await openWith(page, ['a']);
  const done = completed(page);
  await toggleCompleted(page);
  await expect(done).toBeVisible();
  await done.getByRole('button', { name: /Close/ }).click();
  await expect(done).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await toggleCompleted(page);
  await done.getByRole('heading').first().click();
  await page.keyboard.press('Escape');
  await expect(done).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
});

test('Escape with items selected in the panel drops the selection first; a board note’s Ctrl+Z is the board’s', async ({ page }) => {
  await noteOnBoard(page, 'note');
  await openWith(page, ['a', 'b']);
  const picked = panel(page).locator('.todo-item.picked');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+a');
  await expect(picked).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(picked).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  // Items still selected in the panel, typing in a note on the board: Ctrl+Z there undoes the note's typing.
  await items(panel(page)).first().click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+a');
  await expect(picked).toHaveCount(2);
  const text = boardCards(page).first().getByRole('textbox').first();
  await text.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' more');
  await expect(text).toHaveValue('note more');
  await page.keyboard.press('Control+z');
  await expect(text).not.toHaveValue('note more');
  expect(await texts(panel(page))).toEqual(['a', 'b']);
});

test('with the Main checklist board itself open, items still reorder by dragging in the panel', async ({ page }) => {
  await openWith(page, ['zebra first', 'yak second']);
  // Open its board from a search on every board.
  await page.mouse.click(1000, 820);
  await page.keyboard.press('Control+f');
  await page.getByRole('searchbox', { name: 'Search the board' }).fill('zebra');
  await page.getByRole('search').getByRole('button', { name: 'All boards', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search the board' }).press('Enter');
  await expect(page.getByLabel('Board name')).toHaveValue('Main checklist');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeVisible();
  const rows = panel(page).locator('[data-item-id]');
  await rows.first().hover();
  const grip = await box(rows.first().getByRole('button', { name: 'Drag item' }));
  const second = await box(rows.nth(1));
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x, grip.y + 20, { steps: 4 });
  await page.mouse.move(grip.x, second.y + second.height - 3, { steps: 6 });
  await expect(page.getByTestId('item-ghost')).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(() => texts(panel(page))).toEqual(['yak second', 'zebra first']);
});

const saved = (page: Page) => page.evaluate(() => localStorage.getItem('note-board:v1') ?? '');

test('opening the panel saves nothing: it shows an empty list, and the first typing makes the list', async ({ page }) => {
  await noteOnBoard(page, 'on home');
  await expect.poll(() => saved(page)).toContain('on home');
  const before = await saved(page);
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  const empty = items(panel(page));
  await expect(empty).toHaveCount(1);
  await expect(empty).toHaveAttribute('placeholder', 'Add an item');
  await expect(empty).toBeFocused();
  // Nothing is written by opening (so a device with an old offline copy has nothing to upload), nor by closing.
  await page.waitForTimeout(800);
  expect(await saved(page)).toBe(before);
  await panel(page).getByRole('button', { name: 'Close checklist' }).click();
  await button(page).click();
  await page.waitForTimeout(800);
  expect(await saved(page)).toBe(before);
  // Typing makes it, and the typing carries on in the new list's item.
  await page.keyboard.type('pay rent');
  await expect.poll(() => saved(page)).toContain('Main checklist');
  expect(await texts(panel(page))).toEqual(['pay rent']);
  await expect(items(panel(page))).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('water plants');
  expect(await texts(panel(page))).toEqual(['pay rent', 'water plants']);
  await expect(boardCards(page)).toHaveCount(1);
  await expect(boardCards(page)).toContainText('on home');
});

test('while Version history shows an old version, the panel is read-only, with a note saying so', async ({ page }) => {
  await openWith(page, ['keep me']);
  await noteOnBoard(page, 'later note');
  await toggleHistory(page);
  const history = page.getByRole('complementary', { name: 'Version history' });
  await history.getByRole('region').getByRole('button').first().click();
  const banner = page.getByRole('region', { name: 'Looking at an earlier version' });
  await expect(banner).toBeVisible();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByText('Viewing an old version')).toBeVisible();
  const item = items(panel(page)).first();
  await expect(item).toHaveAttribute('readonly', '');
  await expect(panel(page).getByLabel('Done: keep me')).toBeDisabled();
  await item.click();
  await page.keyboard.type('xyz');
  expect(await texts(panel(page))).toEqual(['keep me']);
  // Back to the current version: it can be changed again.
  await banner.getByRole('button', { name: 'Back to current' }).click();
  await expect(panel(page).getByText('Viewing an old version')).toHaveCount(0);
  await expect(items(panel(page)).first()).not.toHaveAttribute('readonly', '');
});

test('the empty list acts as a list: Enter adds no line break, copied items paste in as items', async ({ page }) => {
  // Two items copied from a list on the board.
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.press('Tab');
  await page.keyboard.type('alpha');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('beta');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+a');
  await expect(boardCards(page).locator('.todo-item.picked')).toHaveCount(2);
  await page.keyboard.press('Control+c');
  await button(page).click();
  await expect(items(panel(page))).toBeFocused();
  // Enter in the empty item does nothing (as in a list), so the first item gets no line break.
  await page.keyboard.press('Enter');
  await page.keyboard.type('x');
  expect(await texts(panel(page))).toEqual(['x']);
  await page.keyboard.press('Control+z');
  await expect(items(panel(page))).toHaveAttribute('placeholder', 'Add an item');
  await expect.poll(() => texts(panel(page))).toEqual(['']);
  // Ctrl+V: the items, with their level, not their text in one item.
  await items(panel(page)).click();
  await page.keyboard.press('Control+v');
  await expect.poll(() => texts(panel(page))).toEqual(['alpha', 'beta']);
  await expect(panel(page).locator('.todo-item').nth(1)).toHaveAttribute('style', /--indent: [1-9]/);
});

test('with the Main checklist board open, an old version of it leaves the panel showing the current list, read-only', async ({ page }) => {
  await openWith(page, ['zebra now']);
  await page.mouse.click(1000, 820);
  await page.keyboard.press('Control+f');
  await page.getByRole('searchbox', { name: 'Search the board' }).fill('zebra');
  await page.getByRole('search').getByRole('button', { name: 'All boards', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search the board' }).press('Enter');
  await expect(page.getByLabel('Board name')).toHaveValue('Main checklist');
  await page.keyboard.press('Escape');
  await toggleHistory(page);
  // The oldest version, from before the list was made.
  await page.getByRole('complementary', { name: 'Version history' }).getByRole('region').getByRole('button').last().click();
  await expect(page.getByRole('region', { name: 'Looking at an earlier version' })).toBeVisible();
  await expect(panel(page).getByText('Viewing an old version')).toBeVisible();
  expect(await texts(panel(page))).toEqual(['zebra now']);
});

// Header (owner request, 2026-11-19): "Clean up" is as big as the title, and the done count sits level with it, whatever
// the font's own proportions (the app's font is the first one; the others stand in for fonts with other metrics).
for (const font of ["'Nunito', sans-serif", "'IBM Plex Sans', sans-serif", 'Inter, sans-serif', "'DejaVu Sans', sans-serif", 'Carlito, sans-serif']) {
  test(`in the panel header Clean up is as big as the title and the done count sits level with it (${font.split(',')[0]})`, async ({ page }) => {
    await openWith(page, ['one', 'two']);
    await panel(page).getByRole('checkbox').first().check();
    await page.evaluate((f) => document.documentElement.style.setProperty('--font', f), font);
    await fontsLoaded(page);
    const head = panel(page).locator('.history-head');
    await expect(head.locator('.checklist-count')).toHaveText('1/2');
    await expect(head.getByRole('button', { name: 'Clean up' })).toBeVisible();
    const r = await head.evaluate((h) => {
      h.style.fontSize = '20px'; // an inherited size would follow this; Clean up's own 16px does not
      const ctx = document.createElement('canvas').getContext('2d')!;
      // Baseline (found with a zero-size inline probe that sits on it) and the middle of the given glyphs above it,
      // from the font: the way the list count on a card is checked (checklist-done-count.spec.ts).
      const middle = (el: Element, glyphs: string) => {
        const cs = getComputedStyle(el);
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} 1000px ${cs.fontFamily}`;
        const ascent = (ctx.measureText(glyphs).actualBoundingBoxAscent * parseFloat(cs.fontSize)) / 1000;
        const probe = document.createElement('span');
        probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
        el.appendChild(probe);
        const baseline = probe.getBoundingClientRect().bottom;
        probe.remove();
        return baseline - ascent / 2;
      };
      const title = h.querySelector('h2')!;
      return {
        digits: middle(h.querySelector('.checklist-count')!, '0123456789') - middle(title, 'H'),
        cleanUp: getComputedStyle(h.querySelector('.list-clean-up')!).fontSize,
        cleanUpWeight: getComputedStyle(h.querySelector('.list-clean-up')!).fontWeight,
        cleanUpColor: getComputedStyle(h.querySelector('.list-clean-up')!).color,
        titleColor: getComputedStyle(h.querySelector('h2')!).color,
        title: getComputedStyle(title).fontSize,
      };
    });
    expect(r.cleanUp).toBe(r.title);
    expect(r.cleanUpWeight).toBe('600');
    expect(r.cleanUpColor).toBe(r.titleColor);
    expect(Math.abs(r.digits), `the digits' middle is ${r.digits.toFixed(2)}px off the title's cap-height middle`).toBeLessThanOrEqual(0.75);
  });
}

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  const tile = (page: Page, name: string) => page.getByRole('dialog', { name: 'More' }).locator('.phone-tiles').getByRole('button', { name, exact: true });
  const topButton = (page: Page, name: string) => page.locator('header.toolbar.phone').getByRole('button', { name, exact: true });
  const moreButton = (page: Page) => page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true });

  test('the top bar’s Checklist button fills the screen; opening the Journal shows one panel at a time', async ({ page }) => {
    await topButton(page, 'Checklist').tap();
    await expect(panel(page)).toBeVisible();
    expect((await box(panel(page))).width).toBeGreaterThanOrEqual(389);
    await expect(handle(page)).toHaveCount(0);
    // Like the Journal there, it covers the bottom bar: its × closes it.
    await panel(page).getByRole('button', { name: 'Close checklist' }).tap();
    await expect(panel(page)).toHaveCount(0);
    await topButton(page, 'Journal').tap();
    await expect(journal(page)).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
  });

  test('the list sits inset from the screen edge, as on a computer', async ({ page }) => {
    await topButton(page, 'Checklist').tap();
    await items(panel(page)).tap();
    await expectInset(page);
  });

  test('its Clean up button can be pressed from a little above and beside its words', async ({ page }) => {
    await topButton(page, 'Checklist').tap();
    await items(panel(page)).tap();
    await page.keyboard.type('milk');
    await panel(page).getByRole('checkbox').first().tap();
    const clean = panel(page).getByRole('button', { name: 'Clean up', exact: true });
    await expect(clean).toBeVisible();
    const b = await box(clean);
    const hit = (x: number, y: number) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent, [x, y]);
    expect(await hit(b.x + b.width / 2, b.y - 8), 'above').toBe('Clean up');
    expect(await hit(b.x - 6, b.y + b.height / 2), 'to the left').toBe('Clean up');
  });

  test('typing in its empty list makes the list, without the keyboard being lost', async ({ page }) => {
    await topButton(page, 'Checklist').tap();
    const empty = items(panel(page));
    await expect(empty).not.toBeFocused(); // the keyboard doesn't cover the list before it has been seen
    await empty.tap();
    await page.keyboard.type('milk');
    expect(await texts(panel(page))).toEqual(['milk']);
    await expect(items(panel(page))).toBeFocused();
  });

  test('the Completed tile shows the checklist’s cleaned-up items with the board’s, and unticking one sends it back', async ({ page }) => {
    await topButton(page, 'Checklist').tap();
    await items(panel(page)).tap();
    await page.keyboard.type('stamps');
    await panel(page).getByRole('checkbox', { name: 'Done: stamps' }).check();
    await panel(page).getByRole('button', { name: 'Clean up' }).tap();
    await panel(page).getByRole('button', { name: 'Close checklist' }).tap(); // it covers the bottom bar
    await moreButton(page).tap();
    await tile(page, 'Completed').tap();
    const done = completed(page);
    await expect(done.locator('.completed-entry', { hasText: 'stamps' }).locator('.completed-from')).toHaveText('Checklist');
    await done.getByRole('checkbox', { name: 'Send "stamps" back to Checklist' }).tap();
    await expect(done).not.toContainText('stamps');
    await done.getByRole('button', { name: /Close/ }).tap();
    await topButton(page, 'Checklist').tap();
    await expect.poll(() => texts(panel(page))).toContain('stamps');
  });
});
