import { devices, expect, test, type Page } from '@playwright/test';
import { arrange, clickEmpty, freshBoardEachTest } from './helpers';

// Line up (owner request 2027-01-02: "line up selected cards in one click"): Arrange › Line up puts the
// selected cards and containers into neat rows and columns, in one undo step.

const KEY = 'note-board:v1';

/** Saves a board with these notes ([id, x, y]) and a container, and opens it. */
async function open(page: Page, notes: [string, number, number][], container?: [number, number]) {
  const cards = Object.fromEntries(notes.map(([id, x, y]) => [id, { id, kind: 'note', color: 'butter', collapsed: false, x, y, w: null, h: null, text: id }]));
  const columns = container ? { col: { id: 'col', title: 'Week', x: container[0], y: container[1], w: 280, h: null, color: null, collapsed: false, cardIds: [] } } : {};
  const board = { name: 'Messy', snap: true, cards, columns, order: [...notes.map(([id]) => id), ...Object.keys(columns)] };
  await page.addInitScript(([key, data]) => !localStorage.getItem(key) && localStorage.setItem(key, data), [KEY, JSON.stringify({ version: 8, home: 'home', boards: { home: board } })] as const);
  await page.goto('/');
  await expect(page.locator('[data-card-id]')).toHaveCount(notes.length);
}

/** Where a block is on the board (not on the screen: it may still be gliding there). */
const at = (page: Page, id: string) =>
  page.locator(`[data-card-id="${id}"], [data-col-id="${id}"]`).evaluate((el: HTMLElement) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: el.offsetWidth, h: el.offsetHeight }));

test.describe('on a computer', () => {
  freshBoardEachTest();

  test('Line up puts a scattered selection in rows and columns; one undo puts it all back', async ({ page }) => {
    await open(page, [['a', 0, 40], ['b', 300, 0], ['d', 600, 60], ['e', 40, 300], ['f', 340, 340]]);
    const before = [await at(page, 'a'), await at(page, 'f')];
    await page.keyboard.press('Control+a');
    await (await arrange(page)).getByRole('button', { name: 'Line up', exact: true }).click();
    const [a, b, d, e, f] = [await at(page, 'a'), await at(page, 'b'), await at(page, 'd'), await at(page, 'e'), await at(page, 'f')];
    expect([b.y, d.y]).toEqual([a.y, a.y]);
    expect(f.y).toBe(e.y);
    expect([e.x, f.x]).toEqual([a.x, b.x]);
    expect([b.x - (a.x + a.w), d.x - (b.x + b.w)]).toEqual([20, 20]);
    await expect(page.locator('.card.selected')).toHaveCount(5);
    await clickEmpty(page);
    await page.keyboard.press('Control+z');
    expect([await at(page, 'a'), await at(page, 'f')]).toEqual(before);
  });

  test('a card that is not selected moves out of the way', async ({ page }) => {
    await open(page, [['a', 0, 0], ['b', 600, 30], ['z', 280, 20]]);
    await page.locator('[data-card-id="a"]').click({ position: { x: 30, y: 12 } });
    await page.locator('[data-card-id="b"]').click({ position: { x: 30, y: 12 }, modifiers: ['Control'] });
    await (await arrange(page)).getByRole('button', { name: 'Line up', exact: true }).click();
    const [a, b, z] = [await at(page, 'a'), await at(page, 'b'), await at(page, 'z')];
    expect(b.y).toBe(a.y);
    const apart = z.x >= b.x + b.w || z.x + z.w <= b.x || z.y >= b.y + b.h || z.y + z.h <= b.y;
    expect(apart).toBe(true);
  });

  test('it is faded until two are selected', async ({ page }) => {
    await open(page, [['a', 0, 0], ['b', 600, 30]], [300, 0]);
    const button = (await arrange(page)).getByRole('button', { name: 'Line up', exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await clickEmpty(page);
    await page.locator('[data-card-id="a"]').click({ position: { x: 30, y: 12 } });
    await page.locator('[data-col-id="col"]').click({ position: { x: 30, y: 12 }, modifiers: ['Control'] });
    await expect((await arrange(page)).getByRole('button', { name: 'Line up', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  });
});

test.describe('on a phone', () => {
  const { defaultBrowserType: _type, ...pixel } = devices['Pixel 7'];
  test.use(pixel);

  test('⋯ has Line up, and it lines up the selected cards', async ({ page }) => {
    await open(page, [['a', 0, 0], ['b', 0, 260]]);
    await page.keyboard.press('Control+a');
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More' }).tap();
    await page.locator('.phone-four').getByRole('button', { name: 'Line up', exact: true }).tap();
    expect(await at(page, 'b')).toMatchObject({ x: 0, y: (await at(page, 'a')).h + 20 });
  });
});
