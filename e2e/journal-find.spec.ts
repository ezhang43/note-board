import { expect, test, type Page } from '@playwright/test';

// Finding things in the Journal (owner request, 2027-01-02): the Search button in its header opens a search of the
// Journal alone and a month of days to jump to. And the highlight key, Ctrl+Shift+H.

// The browser's clock is fixed to Wed 14 Oct 2026.
const NOW = new Date(2026, 9, 14, 10, 0, 0);
const TODAY = 'Wed 14 Oct 2026';
const TUESDAY = 'Tue 13 Oct 2026';
const AUGUST = 'Mon 3 Aug 2026';
const LAST_YEAR = 'Fri 7 Nov 2025';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Journal' });
const day = (page: Page, date: string) => panel(page).getByRole('button', { name: new RegExp(`^${date}`) });
const box = (page: Page, date: string) => panel(page).getByRole('textbox', { name: `Journal, ${date}` });
const reading = (page: Page, date: string) => panel(page).getByRole('article', { name: `Journal, ${date}` });
const find = (page: Page) => panel(page).getByRole('button', { name: 'Search the Journal or go to a day' });
const search = (page: Page) => panel(page).getByRole('searchbox', { name: 'Search the Journal' });
const month = (page: Page) => panel(page).getByRole('group', { name: 'Go to a day' });
const pick = (page: Page, date: string) => month(page).getByRole('button', { name: date, exact: true });
const status = (page: Page) => panel(page).locator('.jf-count');
const openJournal = async (page: Page) => {
  const button = page.locator('.corner-controls').getByRole('button', { name: 'Journal', exact: true });
  if (await button.isVisible()) return button.click();
  await page.locator('header.toolbar.phone').getByRole('button', { name: 'Journal', exact: true }).tap();
};
const savedBoards = (page: Page) => page.evaluate(() => localStorage.getItem('note-board:v1'));
/** The words the browser marks in the open notes (the CSS highlight named journal-find). */
const marked = (page: Page) =>
  page.evaluate(() => [...((CSS as unknown as { highlights: Map<string, Iterable<Range>> }).highlights.get('journal-find') ?? [])].map((r) => r.toString()));

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await openJournal(page);
  await page.waitForTimeout(400);
  await page.evaluate(
    ([today, tuesday, august, lastYear]) => {
      const raw = JSON.parse(localStorage.getItem('note-board:v1')!);
      const [id] = Object.entries(raw.boards).find(([, b]) => (b as { name: string }).name === 'Journal')!;
      const board = raw.boards[id];
      const note = Object.values(board.cards)[0] as { id: string; y: number; text: string };
      note.text = `${today}\n\nquiet morning`;
      const add = (key: string, text: string, more = {}) => {
        board.cards[key] = { ...note, id: key, text, y: note.y + 400 * board.order.length, ...more };
        board.order.push(key);
      };
      const rich = [{ type: 'p', runs: [{ text: 'Went out for oat m' }, { text: 'ilk', b: true }] }];
      add('e1', `${tuesday}\n\nWent out for oat milk`, { rich });
      add('e2', `${august}\n\nsea and sun\nMilk in the tent\n${'a long day\n'.repeat(60)}`);
      add('e3', `${lastYear}\n\nrain`);
      add('e4', 'Mon 12 Oct 2026\n\n');
      add('g1', 'Shopping\n\nmilk, eggs', { general: 1 });
      add('g2', 'Ideas\n\na raft', { general: 2 });
      localStorage.setItem('note-board:v1', JSON.stringify(raw));
    },
    [TODAY, TUESDAY, AUGUST, LAST_YEAR],
  );
  await page.reload();
  await openJournal(page);
  (page as Page & { errors: string[] }).errors = errors;
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors: string[] }).errors).toEqual([]);
});

test('Ctrl+Shift+H puts the yellow highlight on the selected words, and takes it off again', async ({ page }) => {
  await expect(box(page, TODAY)).toBeFocused();
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.keyboard.press('Control+Shift+H');
  await expect(box(page, TODAY).locator('[data-hl="yellow"]')).toHaveText('morning');
  await expect(panel(page).getByRole('button', { name: 'Highlight yellow' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+Shift+H');
  await expect(box(page, TODAY).locator('[data-hl]')).toHaveCount(0);
  // With nothing selected it is for the words typed next, and it is one undo step like the button.
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Shift+H');
  await page.keyboard.type(' tea');
  await expect(box(page, TODAY).locator('[data-hl="yellow"]')).toHaveText(' tea');
});

test('Ctrl+Shift+H on words partly yellow, or another color, makes them all yellow', async ({ page }) => {
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.keyboard.press('Control+Shift+H');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+Shift+H');
  await expect(box(page, TODAY).locator('[data-hl="yellow"]')).toHaveText('quiet morning');
});

test('the search finds words in the Journal alone: the general notes and days that have them, and clearing it brings everything back', async ({ page }) => {
  await find(page).click();
  await expect(search(page)).toBeFocused();
  await search(page).fill('milk');
  await expect(status(page)).toHaveText('2 days, 1 general note');
  await expect(month(page)).toHaveCount(0); // the results take its place
  // Each shows the line that was found, with the words marked; its month is named.
  await expect(day(page, TUESDAY)).toContainText('Went out for oat milk');
  await expect(day(page, AUGUST)).toContainText('Milk in the tent');
  await expect(day(page, AUGUST).locator('mark')).toHaveText('Milk');
  await expect(panel(page).getByText('August 2026')).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Shopping', exact: true })).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Ideas', exact: true })).toHaveCount(0);
  await expect(day(page, TODAY)).toHaveCount(0);
  await search(page).fill('zebra');
  await expect(status(page)).toHaveText('Nothing found');
  await search(page).fill('');
  await expect(status(page)).toHaveText('');
  await expect(month(page)).toBeVisible();
  await expect(box(page, TODAY)).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Ideas', exact: true })).toBeVisible();
});

test('a day found opens in the results for reading, with every match marked, and can be edited there', async ({ page }) => {
  await find(page).click();
  await search(page).fill('milk');
  const before = await savedBoards(page);
  await page.keyboard.press('Enter'); // to the first result
  await expect(panel(page).getByRole('button', { name: 'Shopping', exact: true })).toBeFocused();
  await day(page, TUESDAY).click();
  await expect(reading(page, TUESDAY)).toBeVisible();
  expect(await marked(page)).toEqual(['milk']); // over two looks: "oat m" + bold "ilk"
  await day(page, AUGUST).click();
  expect(await marked(page)).toEqual(['milk', 'Milk']);
  expect(await savedBoards(page)).toBe(before); // searching and reading save nothing
  // Edited so it no longer has the words: it stays until the search changes.
  await panel(page).getByRole('button', { name: `Edit ${TUESDAY}`, exact: true }).click();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('juice');
  await expect(box(page, TUESDAY)).toHaveText('Went out for oat juice');
  await search(page).fill('mil');
  await expect(day(page, TUESDAY)).toHaveCount(0);
});

test('closing the search brings the Journal back as it was, with no marks left', async ({ page }) => {
  await find(page).click();
  await search(page).fill('milk');
  await day(page, TUESDAY).click();
  await expect(reading(page, TUESDAY)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible(); // the first Escape closes the search only
  await expect(find(page)).toBeFocused();
  await expect(reading(page, TUESDAY)).toHaveCount(0); // folded, as it was before the search
  await expect(day(page, TUESDAY)).toBeVisible();
  expect(await marked(page)).toEqual([]);
  await find(page).click();
  await expect(search(page)).toHaveValue('');
  await panel(page).getByRole('button', { name: 'Close the search' }).click();
  await expect(search(page)).toHaveCount(0);
});

test('the day picker shows which days have writing, and picking one opens it, whatever group it is in', async ({ page }) => {
  await find(page).click();
  const months = month(page).getByRole('combobox', { name: 'Month' });
  await expect(months).toHaveValue('2026-10');
  await expect(pick(page, TUESDAY)).toBeEnabled();
  await expect(pick(page, TODAY)).toHaveAttribute('aria-current', 'date');
  await expect(pick(page, 'Mon 12 Oct 2026')).toBeDisabled(); // its note is empty
  await expect(pick(page, 'Thu 15 Oct 2026')).toBeDisabled();
  // Only months with writing are offered, newest first.
  await expect(months.locator('option')).toHaveText(['October 2026', 'August 2026', 'November 2025']);
  await expect(month(page).getByRole('button', { name: 'Later month' })).toBeDisabled();
  await month(page).getByRole('button', { name: 'Earlier month' }).click();
  await expect(months).toHaveValue('2026-08');
  await pick(page, AUGUST).click();
  await expect(search(page)).toHaveCount(0);
  await expect(reading(page, AUGUST)).toBeVisible();
  await expect(day(page, AUGUST)).toBeFocused();
  await expect(day(page, AUGUST)).toBeInViewport();
  // Another year, by the month list.
  await find(page).click();
  await months.selectOption('2025-11');
  await pick(page, LAST_YEAR).click();
  await expect(reading(page, LAST_YEAR)).toHaveText('rain');
  await expect(day(page, LAST_YEAR)).toBeInViewport();
  // Today goes to today's page, ready to type.
  await find(page).click();
  await pick(page, TODAY).click();
  await expect(box(page, TODAY)).toBeFocused();
  await expect(box(page, TODAY)).toBeInViewport();
});

test('Ctrl+Z in the search box undoes its own typing, never the Journal', async ({ page }) => {
  await page.keyboard.type('!');
  await expect(box(page, TODAY)).toHaveText('quiet morning!');
  await find(page).click();
  await page.keyboard.type('mlik');
  await page.keyboard.press('Control+z');
  await expect(search(page)).not.toHaveValue('mlik');
  await page.keyboard.press('Escape');
  await expect(box(page, TODAY)).toHaveText('quiet morning!');
});

test('Escape in an input method leaves the search and its words alone', async ({ page }) => {
  await find(page).click();
  await search(page).fill('milk');
  await search(page).evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true })));
  await expect(search(page)).toHaveValue('milk');
  await expect(panel(page)).toBeVisible();
});

test('at the oldest month its button keeps the keyboard, and Escape there closes only the search', async ({ page }) => {
  await find(page).click();
  const earlier = month(page).getByRole('button', { name: 'Earlier month' });
  await earlier.click();
  await earlier.click();
  await expect(earlier).toBeDisabled();
  await expect(earlier).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
});

test('the day picker works from the keyboard', async ({ page }) => {
  await find(page).click();
  await page.keyboard.press('ArrowDown'); // from the search box into the month, on today
  await expect(pick(page, TODAY)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(pick(page, TUESDAY)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reading(page, TUESDAY)).toBeVisible();
});

test('adding a general note or folding them all closes the search first', async ({ page }) => {
  await find(page).click();
  await search(page).fill('milk');
  await panel(page).getByRole('button', { name: 'Add a general note' }).click();
  await expect(search(page)).toHaveCount(0);
  await expect(panel(page).getByRole('textbox', { name: 'Name' })).toBeFocused();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test('the keyboard waits for a tap on the search box, and every button is big enough to press', async ({ page }) => {
    await find(page).tap();
    await expect(search(page)).toBeVisible();
    await expect(search(page)).not.toBeFocused();
    for (const b of [find(page), pick(page, TUESDAY), month(page).getByRole('button', { name: 'Earlier month' }), panel(page).getByRole('button', { name: 'Close the search' })]) {
      // Polled: a button just tapped is a little smaller for a moment.
      await expect.poll(async () => Math.round((await b.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
      const r = (await b.boundingBox())!;
      expect(r.x + r.width).toBeLessThanOrEqual(360);
    }
    await pick(page, TUESDAY).tap();
    await expect(reading(page, TUESDAY)).toBeInViewport();
  });
});
