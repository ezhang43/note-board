import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, box, cards, fontsLoaded, toggleHistory } from './helpers';

// Dragging a checklist item onto a day of the Google Calendar panel (owner request, 2027-01-02): it opens the
// new-event form with the item's words in it, and the item stays in its list.

const tag = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (d: Date) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
/** A Sunday, so the whole week lies ahead: Team stand-up 9–9:15am every day, Dentist 10–11am today (a 45m gap). */
const PINNED = new Date(2026, 10, 15, 12, 0);
const daysFromToday = (n: number) => new Date(PINNED.getFullYear(), PINNED.getMonth(), PINNED.getDate() + n);

const dock = (page: Page) => page.locator('.corner-controls');
const calendar = (page: Page) => page.getByRole('complementary', { name: 'Google Calendar' });
const checklist = (page: Page) => page.getByRole('complementary', { name: 'Checklist' });
const day = (page: Page, d: Date) => calendar(page).getByRole('region', { name: label(d) });
const form = (page: Page) => calendar(page).getByRole('form', { name: 'New event' });
const ghost = (page: Page) => page.getByTestId('item-ghost');
const texts = (list: Locator) => list.locator('[data-item-id] .item-text > textarea').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));

async function open(page: Page) {
  await page.clock.setFixedTime(PINNED);
  await page.setExtraHTTPHeaders({ 'x-demo-today': key(PINNED) });
  await page.goto(`/?demo-user=Drop${tag()}`);
  await fontsLoaded(page);
}
const openCalendar = async (page: Page) => {
  await dock(page).getByRole('button', { name: 'Google Calendar' }).click();
  await expect(day(page, PINNED)).toBeVisible();
};
/** Types `items` in the Checklist panel. */
async function inChecklist(page: Page, items: string[]) {
  await dock(page).getByRole('button', { name: 'Checklist' }).click();
  await checklist(page).locator('.item-text > textarea').first().click();
  for (const [i, text] of items.entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(text);
  }
}
/** Drags the item at `n` of `list` by its grip to `x`, `y`, still holding it. */
async function hold(page: Page, list: Locator, n: number, x: number, y: number) {
  const row = list.locator('[data-item-id]').nth(n);
  await row.hover();
  const g = await box(row.getByRole('button', { name: 'Drag item' }));
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 10 });
}
const middle = async (l: Locator) => {
  const b = await box(l);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** What is drawn on top at the ghost's middle (it takes no presses, so that is switched on to look). */
const ghostOnTop = (page: Page) =>
  ghost(page).evaluate((el) => {
    el.style.pointerEvents = 'auto';
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    el.style.pointerEvents = '';
    return !!top && el.contains(top);
  });

test('an item from the Checklist panel let go on a day opens the new-event form with its words; Enter saves it and the item stays', async ({ page }) => {
  await open(page);
  await inChecklist(page, ['Book flights', 'Call the bank']);
  await openCalendar(page);
  const thursday = day(page, daysFromToday(4));
  const at = await middle(thursday);
  await hold(page, checklist(page), 1, at.x, at.y);
  await expect(thursday).toHaveAttribute('data-drop', '');
  await expect(ghost(page)).toContainText('Call the bank');
  await expect(ghost(page)).toContainText('Add to Thu 19 Nov');
  expect(await ghostOnTop(page)).toBe(true);
  await page.mouse.up();

  await expect(ghost(page)).toHaveCount(0);
  await expect(calendar(page).locator('[data-drop]')).toHaveCount(0);
  await expect(form(page).getByLabel('Title')).toHaveValue('Call the bank');
  await expect(form(page).getByLabel('Title')).toBeFocused();
  await expect(form(page).getByLabel('Start date')).toHaveValue('2026-11-19');
  await expect(form(page).getByLabel('Start time')).toHaveValue('12:00 PM');
  await expect(form(page).getByLabel('End time')).toHaveValue('1:00 PM');
  // Nothing is in the calendar until it is saved.
  await expect(thursday.getByRole('button', { name: /Call the bank/ })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(form(page)).toHaveCount(0);
  await expect(thursday.getByRole('button', { name: '12 – 1pm Call the bank' })).toBeVisible();
  expect(await texts(checklist(page))).toEqual(['Book flights', 'Call the bank']);
});

test('an item from a list on the board, let go on a Month day: same form; the board stays still and keeps its list', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 900 }); // room for the list beside the Month view
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('Dinner with Sam 8pm');
  await openCalendar(page);
  await calendar(page).getByRole('button', { name: 'Month' }).click();
  // Saturday, by the window's right edge, where a drag over the board would move it.
  const cell = calendar(page).getByRole('gridcell', { name: new RegExp(`^${label(daysFromToday(13))}`) });
  await expect(cell).toBeVisible();
  const canvas = page.getByTestId('canvas');
  const pan = await canvas.getAttribute('data-pan-x');
  const r = await box(cell);
  await hold(page, cards(page).first(), 0, r.x + r.width - 12, r.y + r.height / 2);
  await expect(cell).toHaveAttribute('data-drop', '');
  await expect(ghost(page)).toContainText('Add to Sat 28 Nov');
  // All of it in the window, though the pointer is by its edge.
  const g = await box(ghost(page));
  expect(g.x + g.width).toBeLessThanOrEqual(1900);
  await page.waitForTimeout(250); // time for the edge to have moved the board, were it to
  await page.mouse.up();
  expect(await canvas.getAttribute('data-pan-x')).toBe(pan);
  // A time in the words becomes the start, as when it is typed in the form.
  await expect(form(page).getByLabel('Title')).toHaveValue('Dinner with Sam');
  await expect(form(page).getByLabel('Start date')).toHaveValue('2026-11-28');
  await expect(form(page).getByLabel('Start time')).toHaveValue('8:00 PM');
  // Escape adds nothing, and the list is as it was.
  await page.keyboard.press('Escape');
  await expect(form(page)).toHaveCount(0);
  await expect(cell.getByRole('button', { name: /Dinner/ })).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  expect(await texts(cards(page).first())).toEqual(['Dinner with Sam 8pm']);
});

test('over the calendar the dragged item from the board is drawn in front of the panel', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('Water the plants');
  await openCalendar(page);
  const at = await middle(day(page, daysFromToday(2)));
  await hold(page, cards(page).first(), 0, at.x, at.y);
  expect(await ghostOnTop(page)).toBe(true);
  await page.mouse.up();
});

test('let go on a free-time gap the event takes that gap’s time, for as long as the item’s estimate', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('Call the bank');
  const row = cards(page).first().locator('[data-item-id]').first();
  await row.hover();
  await row.getByRole('button', { name: 'Add a time estimate' }).click();
  await page.getByRole('dialog', { name: 'Time estimate' }).getByRole('button', { name: '30m', exact: true }).click();
  await openCalendar(page);
  const gap = day(page, PINNED).getByRole('button', { name: /45m free/ });
  const at = await middle(gap);
  await hold(page, cards(page).first(), 0, at.x, at.y);
  await expect(gap).toHaveAttribute('data-drop', '');
  await expect(day(page, PINNED)).not.toHaveAttribute('data-drop', '');
  await expect(ghost(page)).toContainText('Add at 9:15 – 10am');
  await page.mouse.up();
  await expect(form(page).getByLabel('Title')).toHaveValue('Call the bank');
  await expect(form(page).getByLabel('Start time')).toHaveValue('9:15 AM');
  await expect(form(page).getByLabel('End time')).toHaveValue('9:45 AM');
});

test('let go on the calendar panel but not on a day, the item goes back: no form, and no new list hidden under the panel', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await openCalendar(page);
  const at = await middle(calendar(page).getByRole('heading', { name: 'Google Calendar' }));
  await hold(page, cards(page).first(), 0, at.x, at.y);
  await expect(ghost(page)).not.toContainText('Drop to make a new list');
  await page.mouse.up();
  await expect(ghost(page)).toHaveCount(0);
  await expect(form(page)).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  expect(await texts(cards(page).first())).toEqual(['one', 'two']);
});

test('Escape while an item is dragged over the calendar only cancels the drag: the panel stays and the item is where it was', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('one');
  await openCalendar(page);
  const at = await middle(day(page, daysFromToday(2)));
  await hold(page, cards(page).first(), 0, at.x, at.y);
  await page.keyboard.press('Escape');
  await expect(ghost(page)).toHaveCount(0);
  await expect(calendar(page).locator('[data-drop]')).toHaveCount(0);
  await page.mouse.move(at.x, at.y + 30, { steps: 3 });
  await page.mouse.up();
  await expect(calendar(page)).toBeVisible();
  await expect(form(page)).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  expect(await texts(cards(page).first())).toEqual(['one']);
});

test('after that Escape the board stays still too, with the button still held by the window’s edge', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('one');
  await openCalendar(page);
  await calendar(page).getByRole('button', { name: 'Month' }).click();
  const canvas = page.getByTestId('canvas');
  const pan = await canvas.getAttribute('data-pan-x');
  const r = await box(calendar(page).getByRole('gridcell', { name: new RegExp(`^${label(daysFromToday(13))}`) }));
  await hold(page, cards(page).first(), 0, r.x + r.width - 12, r.y + r.height / 2);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250); // time for the edge to have moved the board, were it to
  expect(await canvas.getAttribute('data-pan-x')).toBe(pan);
  await page.mouse.up();
});

test('the wheel scrolls the days under an item held still: the outline, the label and the form follow', async ({ page }) => {
  await open(page);
  await inChecklist(page, ['Call the bank']);
  await openCalendar(page);
  const at = await middle(day(page, daysFromToday(4)));
  await hold(page, checklist(page), 0, at.x, at.y);
  await expect(ghost(page)).toContainText('Add to Thu 19 Nov');
  await page.mouse.wheel(0, 120);
  await expect(ghost(page)).not.toContainText('Thu 19 Nov');
  const now = calendar(page).locator('.cal-day[data-drop]');
  await expect(now).toHaveCount(1);
  const date = (await now.getAttribute('data-day'))!;
  expect(date > '2026-11-19').toBe(true);
  await expect(ghost(page)).toContainText(`Add to ${await now.getAttribute('aria-label')}`);
  await page.mouse.up();
  await expect(form(page).getByLabel('Start date')).toHaveValue(date);
});

test('let go over Version history, an item from the board goes back too', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await toggleHistory(page);
  const at = await middle(page.getByRole('complementary', { name: 'Version history' }));
  await hold(page, cards(page).first(), 0, at.x, at.y);
  await expect(ghost(page)).not.toContainText('Drop to make a new list');
  await page.mouse.up();
  await expect(cards(page)).toHaveCount(1);
  expect(await texts(cards(page).first())).toEqual(['one', 'two']);
});

test('the board stays still too while the item is over the calendar’s own header by the window’s edge', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 900 });
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  await page.keyboard.type('one');
  await openCalendar(page);
  const canvas = page.getByTestId('canvas');
  const pan = await canvas.getAttribute('data-pan-x');
  const r = await box(calendar(page).getByRole('button', { name: 'Week', exact: true }));
  await hold(page, cards(page).first(), 0, 1900 - 12, r.y + r.height / 2);
  await page.waitForTimeout(250); // time for the edge to have moved the board, were it to
  expect(await canvas.getAttribute('data-pan-x')).toBe(pan);
  await page.mouse.up();
  await expect(cards(page)).toHaveCount(1);
});

test('let go on a day of the calendar’s search results nothing happens, and no day is outlined', async ({ page }) => {
  await open(page);
  await inChecklist(page, ['Call the bank']);
  await openCalendar(page);
  await calendar(page).getByRole('button', { name: 'Search events' }).click();
  await calendar(page).getByRole('searchbox', { name: 'Search events' }).fill('dentist');
  const found = calendar(page).getByRole('button', { name: /Dentist/ }).first();
  await expect(calendar(page).getByRole('button', { name: /Team stand-up/ })).toHaveCount(0);
  const at = await middle(found);
  await hold(page, checklist(page), 0, at.x, at.y);
  await expect(calendar(page).locator('[data-drop]')).toHaveCount(0);
  await expect(ghost(page)).not.toContainText('Add to');
  await page.mouse.up();
  await expect(form(page)).toHaveCount(0);
  expect(await texts(checklist(page))).toEqual(['Call the bank']);
});

test('while an open event waits for Google no day is outlined, and letting go leaves that event open', async ({ page }) => {
  await open(page);
  await inChecklist(page, ['Call the bank']);
  await openCalendar(page);
  // Google never answers the deletion of a whole series, so its card stays, busy.
  await page.route('**/__calendar/**', (route) => (route.request().method() === 'DELETE' ? undefined : route.continue()));
  await day(page, daysFromToday(1)).getByRole('button', { name: /Team stand-up/ }).click();
  const card = calendar(page).getByRole('dialog', { name: 'Team stand-up' });
  await card.getByRole('button', { name: 'Delete event' }).click();
  await card.getByRole('button', { name: 'All events' }).click();
  await expect(card).toHaveAttribute('data-busy', 'true');
  const at = await middle(day(page, daysFromToday(5)));
  await hold(page, checklist(page), 0, at.x, at.y);
  await expect(ghost(page)).toBeVisible();
  await expect(calendar(page).locator('[data-drop]')).toHaveCount(0);
  await expect(ghost(page)).not.toContainText('Add to');
  await page.mouse.up();
  await expect(form(page)).toHaveCount(0);
  await expect(card).toBeVisible();
  expect(await texts(checklist(page))).toEqual(['Call the bank']);
});

test('several selected items let go on a day make one event with all their words', async ({ page }) => {
  await open(page);
  await page.mouse.click(300, 700);
  await add(page, 'Checklist');
  for (const [i, text] of ['Milk', 'Bread', 'Eggs'].entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(text);
  }
  const list = cards(page).first();
  await openCalendar(page);
  // From the start of "Milk" to the start of "Eggs": all of the first two.
  const [from, to] = [await box(list.getByLabel('Item text').nth(0)), await box(list.getByLabel('Item text').nth(2))];
  await page.mouse.move(from.x + 1, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 1, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(list.locator('.todo-item.picked')).toHaveCount(2);
  const at = await middle(day(page, daysFromToday(4)));
  await hold(page, list, 1, at.x, at.y);
  await expect(ghost(page)).toContainText('Add to Thu 19 Nov');
  await page.mouse.up();
  await expect(form(page).getByLabel('Title')).toHaveValue('Milk, Bread');
  await page.keyboard.press('Enter');
  await expect(day(page, daysFromToday(4)).getByRole('button', { name: '12 – 1pm Milk, Bread' })).toBeVisible();
  expect(await texts(list)).toEqual(['Milk', 'Bread', 'Eggs']);
});
