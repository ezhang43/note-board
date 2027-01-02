import { expect, test, type Page } from '@playwright/test';

// Each day's note in the Journal panel folds like the groups above it (owner request, 2026-10-21):
// its date is a header button; folded, it shows the note's first lines (owner pick, 2026-10-22: earlier days start folded).

// The browser's clock is fixed to Wed 14 Oct 2026; Tue 13 Oct is an earlier day in the same week.
const NOW = new Date(2026, 9, 14, 10, 0, 0);
const TODAY = 'Wed 14 Oct 2026';
const TUESDAY = 'Tue 13 Oct 2026';
const EMPTY = 'Mon 12 Oct 2026';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Journal' });
const day = (page: Page, date: string) => panel(page).getByRole('button', { name: new RegExp(`^${date}`) });
const boxes = (page: Page) => panel(page).getByRole('textbox', { name: /^Journal, / });
/** The earlier days open for reading (journal-reading.spec.ts). */
const readings = (page: Page) => panel(page).getByRole('article', { name: /^Journal, / });
const openJournal = async (page: Page) => {
  const button = page.locator('.corner-controls').getByRole('button', { name: 'Journal', exact: true });
  if (await button.isVisible()) return button.click();
  // On a phone the Journal button is in the top bar.
  await page.locator('header.toolbar.phone').getByRole('button', { name: 'Journal', exact: true }).tap();
};
const savedNotes = (page: Page) =>
  page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('note-board:v1')!);
    const board = Object.values(raw.boards).find((b) => (b as { name: string }).name === 'Journal') as { cards: Record<string, { text: string }> };
    return Object.values(board.cards).map((c) => c.text).sort();
  });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await openJournal(page);
  await page.waitForTimeout(400);
  await page.evaluate(([tuesday, empty]) => {
    const raw = JSON.parse(localStorage.getItem('note-board:v1')!);
    const [id] = Object.entries(raw.boards).find(([, b]) => (b as { name: string }).name === 'Journal')!;
    const board = raw.boards[id];
    const note = Object.values(board.cards)[0] as { y: number };
    board.cards.e1 = { ...note, id: 'e1', text: `${tuesday}\n\nWent for a long walk by the river and then had lunch with everyone, and we talked about the trip until the café closed and the rain started again\nsecond line`, y: note.y + 400 };
    board.cards.e2 = { ...note, id: 'e2', text: `${empty}\n\n`, y: note.y + 800 };
    board.order.push('e1', 'e2');
    localStorage.setItem('note-board:v1', JSON.stringify(raw));
  }, [TUESDAY, EMPTY]);
  await page.reload();
  await openJournal(page);
  (page as Page & { errors: string[] }).errors = errors;
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors: string[] }).errors).toEqual([]);
});

// The page-and-timeline design (owner pick, 2026-10-22): today starts open, every earlier day starts folded
// and shows its first lines; a day opens in place and folds again.
test('today starts open and every earlier day starts folded; its date is a header button that opens it, and folding shows the first line again', async ({ page }) => {
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
  for (const d of [TUESDAY, EMPTY]) await expect(day(page, d)).toHaveAttribute('aria-expanded', 'false');
  await expect(boxes(page)).toHaveCount(1);
  // The date stays, and the note's first line follows it (not the lines after it).
  await expect(day(page, TUESDAY)).toContainText('Went for a long walk by the river');
  await expect(day(page, TUESDAY)).not.toContainText('second line');
  await expect(day(page, TUESDAY).locator('.jd')).toContainText('13');
  await day(page, TUESDAY).click();
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'true');
  await expect(readings(page)).toHaveCount(1);
  await expect(readings(page)).toContainText('second line');
  await expect(day(page, TUESDAY).locator('.jg-peek')).toHaveCount(0);
  await day(page, TUESDAY).click();
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'false');
  await expect(readings(page)).toHaveCount(0);
  await expect(boxes(page)).toHaveCount(1);
});

test('a long first line is cut after two lines, and an empty note shows only its date', async ({ page }) => {
  const peek = day(page, TUESDAY).locator('.jg-peek');
  await expect(peek).toHaveCSS('-webkit-line-clamp', '2');
  await expect(peek).toHaveCSS('overflow', 'hidden');
  expect(await peek.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  // A short note is shown whole, on one line.
  await expect(day(page, EMPTY).locator('.jg-peek')).toHaveCount(0);
  await expect(day(page, EMPTY).locator('.jd')).toContainText('12');
  await day(page, EMPTY).click();
  await expect(day(page, EMPTY)).toHaveAttribute('aria-expanded', 'true');
  await expect(readings(page)).toHaveText('');
});

test('Enter and Space open and fold a day, and the header shows a keyboard focus ring', async ({ page }) => {
  await page.keyboard.press('Shift');
  await day(page, TUESDAY).focus();
  await expect(day(page, TUESDAY)).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'false');
  await expect(day(page, TUESDAY)).toBeFocused();
});

test("today's note can be folded; folding never changes the text, and it is not remembered", async ({ page }) => {
  await page.keyboard.type('hello today');
  await page.waitForTimeout(500);
  const before = await savedNotes(page);
  expect(before.some((t) => t.includes('hello today'))).toBe(true);
  await day(page, TODAY).click();
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'false');
  await expect(day(page, TODAY)).toContainText('hello today');
  await day(page, TUESDAY).click();
  await page.waitForTimeout(500);
  expect(await savedNotes(page)).toEqual(before);
  // Folds are view state: nothing is saved for them, and the panel opens with today open and the earlier days folded again.
  const keys = await page.evaluate(() => Object.keys(localStorage));
  for (const k of keys) expect(await page.evaluate((key) => localStorage.getItem(key), k)).not.toContain('"folded"');
  await page.reload();
  await openJournal(page);
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
  for (const d of [TUESDAY, EMPTY]) await expect(day(page, d)).toHaveAttribute('aria-expanded', 'false');
  await expect(boxes(page).first()).toContainText('hello today');
});

test('folding the day that holds the cursor moves the cursor to its header', async ({ page }) => {
  await expect(boxes(page).first()).toBeFocused();
  await day(page, TODAY).click();
  await expect(day(page, TODAY)).toBeFocused();
  await expect(boxes(page)).toHaveCount(0);
  // The keyboard still works from there: a key meant for the journal never reaches the board behind it.
  await page.keyboard.press('Space');
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
});

test('opening or folding a day does not touch the groups above it', async ({ page }) => {
  await day(page, TUESDAY).click();
  // This year has no header of its own; its month and week are open.
  for (const name of ['October', '12–18 Oct']) await expect(panel(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(panel(page).getByRole('button', { name: '2026', exact: true })).toHaveCount(0);
  // A day opened and its week shut then opened again stays open for this visit.
  await panel(page).getByRole('button', { name: '12–18 Oct', exact: true }).click();
  await panel(page).getByRole('button', { name: '12–18 Oct', exact: true }).click();
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'true');
});

// Every day's header shows the group headers' small arrow (owner request, 2026-11-10): down when open, turned when folded.
const arrow = (page: Page, date: string) =>
  day(page, date).evaluate((el) => {
    const s = getComputedStyle(el, '::before');
    return { shown: s.display !== 'none' && s.content !== 'none', transform: s.transform, width: s.width };
  });

test("today's page and every earlier day show the fold arrow, which turns when the day is folded", async ({ page }) => {
  const open = await arrow(page, TODAY);
  expect(open.shown).toBe(true);
  expect(open.width).toBe('6px');
  expect(open.transform).not.toBe('none');
  await day(page, TODAY).click();
  const shut = await arrow(page, TODAY);
  expect(shut.shown).toBe(true);
  expect(shut.transform).not.toBe(open.transform);
  // The earlier days start folded; opening one turns its arrow the way today's turned.
  const folded = await arrow(page, TUESDAY);
  expect(folded.shown).toBe(true);
  expect(folded.transform).toBe(shut.transform);
  await day(page, TUESDAY).click();
  expect((await arrow(page, TUESDAY)).transform).toBe(open.transform);
});

test('the day arrows turn with the groups\' 150ms motion, and not at all with reduced motion', async ({ page }) => {
  const duration = () => day(page, TODAY).evaluate((el) => getComputedStyle(el, '::before').transitionDuration);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await duration()).toBe('0.15s');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await duration()).toBe('0s');
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the day header is at least 44px tall and opens with a tap', async ({ page }) => {
    const header = day(page, TUESDAY);
    expect((await header.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await header.tap();
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
