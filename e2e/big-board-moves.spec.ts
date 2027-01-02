import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

// Speed on a big board (2027-01-02): moving or zooming the board, or dragging a card, no longer makes every
// card and checklist row work out again whether it changed. Every card looks itself up in the selection when
// it does, so counting those lookups shows who was asked. What is shown must stay the same.

const base = { color: null, collapsed: false, h: null, w: null };
const N = 60;

/** 60 notes in rows of ten, and a checklist. */
function board() {
  const cards: Record<string, unknown> = {
    list: { ...base, id: 'list', kind: 'todo', title: 'List', x: 0, y: 1400, items: Array.from({ length: 20 }, (_, k) => ({ id: `i${k}`, text: `Item ${k}`, done: false, children: [] })) },
  };
  for (let k = 0; k < N; k++) cards[`n${k}`] = { ...base, id: `n${k}`, kind: 'note', text: `Note ${k}`, x: (k % 10) * 260, y: Math.floor(k / 10) * 220 };
  return { name: 'Big', snap: true, cards, columns: {}, order: Object.keys(cards) };
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate((b) => localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board: b })), board());
  await page.reload();
  await fontsLoaded(page);
  await expect(page.locator('[data-card-id="n0"]')).toBeAttached();
  await page.waitForTimeout(300); // the board has been brought into view
  await page.evaluate(() => {
    const w = window as unknown as { asked: number };
    w.asked = 0;
    const includes = Array.prototype.includes;
    Array.prototype.includes = function (this: unknown[], ...args: [unknown, number?]) {
      if (typeof args[0] === 'string' && /^n\d+$/.test(args[0])) w.asked++;
      return includes.apply(this, args);
    };
  });
});

const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: number }).asked);
const transform = (page: Page) => page.locator('.world').evaluate((el) => (el as HTMLElement).style.transform);

test('moving and zooming the board asks no card whether it changed, and the board still follows', async ({ page }) => {
  await page.mouse.move(700, 500);
  const start = await asked(page);
  const at = await transform(page);
  await page.mouse.wheel(200, 100);
  await expect.poll(() => transform(page)).not.toBe(at);
  const zoom = Number(await page.getByTestId('canvas').getAttribute('data-zoom'));
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => Number(await page.getByTestId('canvas').getAttribute('data-zoom'))).toBeGreaterThan(zoom);
  expect((await asked(page)) - start).toBeLessThan(N); // a card that comes into view may be drawn; not all of them, each time
});

test('a change to the board after moving it still reaches the cards', async ({ page }) => {
  await page.mouse.move(700, 500);
  await page.mouse.wheel(40, 40);
  await page.keyboard.press('Control+a');
  await expect(page.locator('.card.selected')).toHaveCount(N + 1);
  await page.mouse.wheel(-40, -40);
  await page.keyboard.press('Escape');
  await expect(page.locator('.card.selected')).toHaveCount(0);
});
