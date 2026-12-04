import { expect, test, type Page } from '@playwright/test';

// The first time the Journal panel opens in a session (this page load), every general note and every earlier day
// is folded and only today's page is open, with the cursor in it (owner request, 2026-12-04, job 383). Later opens in the
// same session keep the folds the person left; a reload starts over. Folds are view state: nothing is saved.

const NOW = new Date(2026, 9, 14, 10, 0, 0);
const TOMORROW = new Date(2026, 9, 15, 10, 0, 0);
const TODAY = 'Wed 14 Oct 2026';
const NEXT_DAY = 'Thu 15 Oct 2026';
const TUESDAY = 'Tue 13 Oct 2026';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Journal' });
const group = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
const day = (page: Page, date: string) => panel(page).getByRole('button', { name: new RegExp(`^${date}`) });
const boxes = (page: Page) => panel(page).getByRole('textbox', { name: /^Journal, / });
const sections = (page: Page) => panel(page).locator('section.journal-notes');
const fold = (page: Page, i: number) => sections(page).nth(i).locator('.jg-notes');
const foldAll = (page: Page) => panel(page).locator('.jn-fold-all');
const addNote = (page: Page) => panel(page).locator('.history-head').getByRole('button', { name: 'Add a general note' });
const storageSnapshot = (page: Page) =>
  page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
const openJournal = async (page: Page) => {
  const button = page.locator('.corner-controls').getByRole('button', { name: 'Journal', exact: true });
  if (await button.isVisible()) return button.click();
  // On a phone the Journal tile is in the More panel.
  await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('dialog', { name: 'More' }).locator('.phone-tiles').getByRole('button', { name: 'Journal', exact: true }).tap();
};
const closeJournal = (page: Page) => page.keyboard.press('Escape').then(() => page.keyboard.press('Escape'));

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as Page & { errors: string[] }).errors = errors;
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await openJournal(page);
  await page.waitForTimeout(400);
  // Two general notes, and an earlier day, written into the saved board; the reload starts a new session.
  await page.evaluate((tuesday) => {
    const raw = JSON.parse(localStorage.getItem('note-board:v1')!);
    const [id] = Object.entries(raw.boards).find(([, b]) => (b as { name: string }).name === 'Journal')!;
    const board = raw.boards[id];
    const note = Object.values(board.cards)[0] as { y: number };
    board.cards.e1 = { ...note, id: 'e1', text: `${tuesday}\n\nWent for a walk\nsecond line`, y: note.y + 400 };
    board.cards.g1 = { ...note, id: 'g1', text: 'Recipes\n\nflour', general: 0, y: note.y + 800 };
    board.cards.g2 = { ...note, id: 'g2', text: 'Packing\n\npassport', general: 1, y: note.y + 1200 };
    board.order.push('e1', 'g1', 'g2');
    localStorage.setItem('note-board:v1', JSON.stringify(raw));
  }, TUESDAY);
  await page.reload();
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors: string[] }).errors).toEqual([]);
});

test('the first open folds every general note and every earlier day; today is the one note open, with the cursor in it', async ({ page }) => {
  await openJournal(page);
  await expect(sections(page)).toHaveCount(2);
  for (const i of [0, 1]) await expect(fold(page, i)).toHaveAttribute('aria-expanded', 'false');
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'false');
  await expect(day(page, TUESDAY)).toContainText('Went for a walk');
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
  await expect(boxes(page)).toHaveCount(1);
  await expect(boxes(page).first()).toBeFocused();
  // Week and month group headers keep their existing open behavior.
  await expect(group(page, 'October')).toHaveAttribute('aria-expanded', 'true');
  await expect(group(page, '12–18 Oct')).toHaveAttribute('aria-expanded', 'true');
  // Fold all / Unfold all and the arrows work as before, and nothing is saved for folds.
  await page.waitForTimeout(400);
  const beforeStorage = await storageSnapshot(page);
  await expect(foldAll(page)).toHaveAttribute('aria-label', 'Unfold all general notes');
  await foldAll(page).click();
  for (const i of [0, 1]) await expect(fold(page, i)).toHaveAttribute('aria-expanded', 'true');
  await fold(page, 0).click();
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'false');
  await day(page, TUESDAY).click();
  await page.waitForTimeout(400);
  expect(await storageSnapshot(page)).toEqual(beforeStorage);
});

test('closing and opening again keeps the folds the person left, and today stays open with the cursor in it', async ({ page }) => {
  await openJournal(page);
  await fold(page, 1).click();
  await day(page, TUESDAY).click();
  await day(page, TODAY).click(); // today folded too
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'false');
  await closeJournal(page);
  await expect(panel(page)).toHaveCount(0);
  await openJournal(page);
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'false');
  await expect(fold(page, 1)).toHaveAttribute('aria-expanded', 'true');
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'true');
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
  await expect(boxes(page).first()).toBeFocused();
});

test('a reload goes back to everything folded but today', async ({ page }) => {
  await openJournal(page);
  await fold(page, 0).click();
  await day(page, TUESDAY).click();
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'true');
  await page.reload();
  await openJournal(page);
  for (const i of [0, 1]) await expect(fold(page, i)).toHaveAttribute('aria-expanded', 'false');
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'false');
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
  await expect(boxes(page).first()).toBeFocused();
});

test('folding today and closing does not unfold it once the next day arrives in the same session', async ({ page }) => {
  await openJournal(page);
  await day(page, TODAY).click();
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'false');
  await closeJournal(page);
  await expect(panel(page)).toHaveCount(0);
  // Next day in the same page load: the previous day (which was folded) stays folded, and the new today opens.
  await page.clock.setFixedTime(TOMORROW);
  await openJournal(page);
  await expect(day(page, NEXT_DAY)).toHaveAttribute('aria-expanded', 'true');
  await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'false');
  await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'false');
  await expect(boxes(page)).toHaveCount(1);
  await expect(boxes(page).first()).toBeFocused();
});

test('before any general note is written, the placeholder General notes starts folded and keeps its fold across opens; + opens the new note', async ({ page }) => {
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('note-board:v1')!);
    const [id] = Object.entries(raw.boards).find(([, b]) => (b as { name: string }).name === 'Journal')!;
    const board = raw.boards[id];
    delete board.cards.g1;
    delete board.cards.g2;
    board.order = board.order.filter((k: string) => k !== 'g1' && k !== 'g2');
    localStorage.setItem('note-board:v1', JSON.stringify(raw));
  });
  await page.reload();
  await openJournal(page);
  await expect(sections(page)).toHaveCount(1);
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'false');
  await expect(boxes(page).first()).toBeFocused();
  // Stays folded when closed and reopened.
  await closeJournal(page);
  await openJournal(page);
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'false');
  // Unfolded, it stays open when closed and reopened.
  await fold(page, 0).click();
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'true');
  await closeJournal(page);
  await openJournal(page);
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'true');
  await expect(boxes(page).first()).toBeFocused();
  // Reload starts over folded; adding a note with + opens the new note while General notes stays folded.
  await page.reload();
  await openJournal(page);
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'false');
  await addNote(page).click();
  await page.keyboard.press('Enter');
  await expect(sections(page)).toHaveCount(2);
  await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'true');
  await expect(fold(page, 1)).toHaveAttribute('aria-expanded', 'false');
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the first open, later opens in the session, and reload work the same as on desktop', async ({ page }) => {
    await openJournal(page);
    for (const i of [0, 1]) await expect(fold(page, i)).toHaveAttribute('aria-expanded', 'false');
    await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'false');
    await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
    await expect(boxes(page)).toHaveCount(1);
    await expect(boxes(page).first()).toBeFocused();
    // Unfold one general note and Tuesday, fold today, close and reopen: folds stay, today opens again.
    await fold(page, 1).tap();
    await day(page, TUESDAY).tap();
    await day(page, TODAY).tap();
    await panel(page).getByRole('button', { name: 'Close journal' }).tap();
    await expect(panel(page)).toHaveCount(0);
    await openJournal(page);
    await expect(fold(page, 0)).toHaveAttribute('aria-expanded', 'false');
    await expect(fold(page, 1)).toHaveAttribute('aria-expanded', 'true');
    await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'true');
    await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
    await expect(boxes(page).first()).toBeFocused();
    // Reload goes back to everything folded except today.
    await page.reload();
    await openJournal(page);
    for (const i of [0, 1]) await expect(fold(page, i)).toHaveAttribute('aria-expanded', 'false');
    await expect(day(page, TUESDAY)).toHaveAttribute('aria-expanded', 'false');
    await expect(day(page, TODAY)).toHaveAttribute('aria-expanded', 'true');
  });
});
