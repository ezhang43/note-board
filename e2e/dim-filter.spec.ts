import { devices, expect, test, type Page } from '@playwright/test';
import { appearance, clickEmpty, freshBoardEachTest } from './helpers';

// Dim the cards that don't match (owner request 2027-01-02: "dim cards that don't match a filter"): filters in
// the Search bar that fade every other card. Only how the board looks: nothing moves and nothing is saved.

const KEY = 'note-board:v1';
const block = (id: string, more: object) => ({ id, color: 'butter', collapsed: false, x: 0, y: 0, w: null, h: null, ...more });
const item = (id: string, text: string, done = false) => ({ id, text, done, children: [] });
const BOARD = {
  name: 'Plans',
  snap: true,
  cards: {
    pack: block('pack', { kind: 'todo', title: 'Pack', items: [item('i1', 'Socks', true), item('i2', 'Passport')], completedOpen: true }),
    booked: block('booked', { kind: 'todo', title: 'Booked', items: [item('i3', 'Flight', true)], completedOpen: true }),
    note: block('note', { kind: 'note', text: 'Passport number', x: 320 }),
    shop: block('shop', { kind: 'note', text: 'Groceries', x: 620, titleColor: 'tomato' }),
  },
  columns: { trip: { id: 'trip', title: 'Trip', x: 0, y: 0, w: 280, h: null, color: 'ocean', collapsed: false, cardIds: ['pack', 'booked'] } },
  order: ['trip', 'note', 'shop'],
};

async function open(page: Page, board: { cards: object; order: string[] } = BOARD) {
  await page.addInitScript(([key, data]) => !localStorage.getItem(key) && localStorage.setItem(key, data), [KEY, JSON.stringify({ version: 8, home: 'home', boards: { home: board } })] as const);
  await page.goto('/');
  await expect(page.locator('[data-card-id]')).toHaveCount(Object.keys(board.cards).length);
}

const bar = (page: Page) => page.getByRole('search', { name: 'Search the board' });
const filters = (page: Page) => bar(page).getByRole('group', { name: 'Dim all but' });
const dimCards = (page: Page) => bar(page).getByRole('button', { name: 'Dim cards' });
const chip = (page: Page, name: string) => filters(page).getByRole('button', { name, exact: true });
/** The cards and containers drawn faint (a card in a faint container counts once, as its container). */
const faint = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-card-id], [data-col-id]')].filter((el) => Number(getComputedStyle(el).opacity) < 0.6).map((el) => el.dataset.cardId ?? el.dataset.colId));

test.describe('on a computer', () => {
  freshBoardEachTest();
  test.beforeEach(async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+f');
    await expect(filters(page)).toHaveCount(0); // out of the way until asked for
    await dimCards(page).click();
  });

  test('Open items dims every card with nothing left to do, says how many stay, and closing Search brings them back', async ({ page }) => {
    const saved = await page.evaluate((k) => localStorage.getItem(k), KEY);
    expect(await faint(page)).toEqual([]);
    await chip(page, 'Open items').click();
    await expect(chip(page, 'Open items')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => faint(page)).toEqual(['booked', 'note', 'shop']);
    await expect(filters(page)).toContainText('1 of 4 cards');
    await expect(page.getByRole('searchbox')).toBeFocused(); // the search box keeps the cursor
    await dimCards(page).click(); // folding the filters away keeps them on
    await expect(filters(page)).toHaveCount(0);
    await expect.poll(() => faint(page)).toEqual(['booked', 'note', 'shop']);
    await page.keyboard.press('Escape');
    await expect(bar(page)).toBeHidden();
    await expect.poll(() => faint(page)).toEqual([]);
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(saved);
  });

  test('the colors on the board can be picked, several at once', async ({ page }) => {
    await expect(filters(page).getByRole('button')).toHaveCount(4); // Matches, Open items, Tomato, Ocean
    await chip(page, 'Ocean').click();
    await expect.poll(() => faint(page)).toEqual(['note', 'shop']);
    await chip(page, 'Tomato').click();
    await expect.poll(() => faint(page)).toEqual(['note']);
    await chip(page, 'Ocean').click();
    await expect.poll(() => faint(page)).toEqual(['trip', 'note']);
    await chip(page, 'Tomato').click();
    await expect.poll(() => faint(page)).toEqual([]);
  });

  test('Matches dims the cards without the words searched for, and follows the words', async ({ page }) => {
    await expect(chip(page, 'Matches')).toHaveAttribute('aria-disabled', 'true'); // nothing typed yet
    await page.keyboard.type('passport');
    await expect(bar(page).getByRole('status')).toHaveText('1 of 2');
    expect(await faint(page)).toEqual([]);
    await chip(page, 'Matches').click();
    await expect.poll(() => faint(page)).toEqual(['booked', 'shop']);
    await page.getByRole('searchbox').fill('groceries');
    await expect.poll(() => faint(page)).toEqual(['trip', 'note']);
    await page.getByRole('searchbox').fill('zebra');
    await expect(filters(page)).toContainText('No cards match');
    await expect.poll(() => faint(page)).toEqual(['trip', 'note', 'shop']);
  });

  test('ticking the last open item dims its list; a dimmed card still works, and is bright while it is used', async ({ page }) => {
    await chip(page, 'Open items').click();
    await page.locator('[data-card-id="pack"]').getByRole('checkbox').nth(1).click();
    await clickEmpty(page);
    await expect.poll(() => faint(page)).toEqual(['trip', 'note', 'shop']);
    await page.locator('[data-card-id="note"] textarea').click();
    await page.keyboard.type('!');
    await expect.poll(() => faint(page)).toEqual(['trip', 'shop']);
    await page.locator('[data-card-id="booked"] input.item-text, [data-card-id="booked"] textarea').first().click();
    await expect.poll(() => faint(page)).toEqual(['note', 'shop']);
  });

  test('works in dark mode too', async ({ page }) => {
    await page.keyboard.press('Escape');
    await (await appearance(page)).getByRole('button', { name: 'Dark mode' }).click();
    await clickEmpty(page);
    await page.keyboard.press('Control+f');
    await dimCards(page).click();
    await chip(page, 'Ocean').click();
    await expect.poll(() => faint(page)).toEqual(['note', 'shop']);
  });
});

test.describe('with a link card', () => {
  freshBoardEachTest();

  test('a dimmed card is bright while it holds the current match, in a link address too', async ({ page }) => {
    const link = block('link', { kind: 'link', title: 'Hotel', url: 'https://example.com/paris', y: 400 });
    await open(page, { ...BOARD, cards: { ...BOARD.cards, link }, order: [...BOARD.order, 'link'] });
    await page.keyboard.press('Control+f');
    await dimCards(page).click();
    await chip(page, 'Open items').click();
    await page.getByRole('searchbox').fill('example.com/paris');
    await expect(bar(page).getByRole('status')).toHaveText('1 of 1');
    await expect.poll(() => faint(page)).toEqual(['booked', 'note', 'shop']);
    await page.getByRole('searchbox').fill('groceries');
    await expect.poll(() => faint(page)).toEqual(['booked', 'note', 'link']);
  });
});

test.describe('on a phone', () => {
  const { defaultBrowserType: _type, ...pixel } = devices['Pixel 7'];
  test.use(pixel);

  test('the filters fit under the search box, each 44px tall', async ({ page }) => {
    await open(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More' }).tap();
    await page.getByRole('dialog').getByRole('button', { name: 'Search' }).tap();
    await dimCards(page).tap();
    await expect(page.getByRole('searchbox')).not.toBeFocused(); // the keyboard makes room for the board
    await chip(page, 'Open items').tap();
    await expect.poll(() => faint(page)).toEqual(['booked', 'note', 'shop']);
    for (const b of [dimCards(page), ...(await filters(page).getByRole('button').all())]) {
      const r = (await b.boundingBox())!;
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.width).toBeGreaterThanOrEqual(44);
      expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    }
  });
});
