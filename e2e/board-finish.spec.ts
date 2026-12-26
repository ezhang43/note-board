import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, box, clickEmpty, columns, fontsLoaded, freshBoardEachTest } from './helpers';

// The board's finish (owner request, 2026-12-26: "make it more fidelity and high quality? It feels a bit clunky and
// cheap at the moment"). The Honey Workshop colors, type and tick boxes stay; what changes is the build quality:
// a calm toolbar without a box round every button, one family of corners and shadows, and rows that never jump.

freshBoardEachTest();

const css = (l: Locator, prop: string) => l.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
const CLEAR = 'rgba(0, 0, 0, 0)';

async function seedList(page: Page, o: { w: number; title: string; ticked: number[]; inColumn?: boolean }) {
  await page.evaluate((o) => {
    const items = ['Socks', 'Toothbrush', 'Charger'].map((text, i) => ({ id: `i${i}`, text, done: o.ticked.includes(i), children: [] as never[] }));
    const list = { id: 't1', kind: 'todo', color: null, collapsed: false, h: null, x: 100, y: 100, w: o.w, title: o.title, completedOpen: true, items };
    const col = { id: 'c1', title: 'Trip', x: 100, y: 100, w: 280, h: null, color: null, collapsed: false, cardIds: ['t1'] };
    const board = o.inColumn
      ? { name: 'T', snap: true, cards: { t1: list }, columns: { c1: col }, order: ['c1'] }
      : { name: 'T', snap: true, cards: { t1: list }, columns: {}, order: ['t1'] };
    localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board }));
  }, o);
  await page.reload();
  await fontsLoaded(page);
  await page.mouse.move(0, 0);
}

test('toolbar buttons have no box until pointed at; the Add buttons sit in one group; Share is the only filled one', async ({ page }) => {
  await page.goto('/?signed-in&demo-user=Finish');
  await fontsLoaded(page);
  await page.mouse.move(700, 600);
  const bar = page.locator('header.toolbar');
  for (const name of ['Undo (Ctrl+Z)', 'Redo (Ctrl+Y)', 'Color of selected cards and containers', 'Arrange', 'File', 'Visualizer', 'Appearance', 'More']) {
    const b = bar.getByRole('button', { name, exact: true });
    expect(await css(b, 'border-top-color'), `${name}: border`).toBe(CLEAR);
    expect(await css(b, 'background-color'), `${name}: fill`).toBe(CLEAR);
  }
  const group = bar.getByRole('group', { name: 'Add' });
  for (const name of ['Note', 'Checklist', 'New container', 'Brain dump']) await expect(group.getByRole('button', { name, exact: true })).toBeVisible();
  expect(await css(group, 'background-color')).not.toBe(CLEAR);
  expect(await css(bar.getByRole('button', { name: 'Share', exact: true }), 'background-color')).toBe('rgb(242, 182, 43)');

  const arrange = bar.getByRole('button', { name: 'Arrange', exact: true });
  await arrange.hover();
  await expect.poll(() => css(arrange, 'background-color')).not.toBe(CLEAR);
});

for (const where of ['a 240px list', 'a list in a container'] as const) {
  test(`ticking an item moves nothing in ${where}: Clean up shows under the last row`, async ({ page }) => {
    await seedList(page, { w: 240, title: 'Groceries for the trip', ticked: [], inColumn: where === 'a list in a container' });
    const list = page.locator('[data-card-id="t1"]');
    const rows = list.locator('[data-item-id]');
    const clean = list.getByRole('button', { name: 'Clean up', exact: true });
    await expect(clean).toHaveCount(0);
    const tops = async () => Promise.all((await rows.all()).map(async (r) => (await box(r)).y));
    const before = await tops();
    const title = await box(list.getByLabel('List title'));

    await rows.nth(1).getByRole('checkbox').click();
    await expect(clean).toBeVisible();
    expect(await tops()).toEqual(before);
    expect(await box(list.getByLabel('List title'))).toEqual(title);

    // Under the last row, its word lined up with the items' text, inside the card.
    const last = await box(rows.last());
    const c = await box(clean);
    const card = await box(list);
    expect(c.y).toBeGreaterThanOrEqual(last.y + last.height - 1);
    expect(c.y + c.height).toBeLessThanOrEqual(card.y + card.height);
    await clean.click();
    await expect(clean).toHaveCount(0);
    await expect(rows).toHaveCount(2);
  });
}

test('the resize mark in a container corner shows only while pointing at it or while it is selected', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'New container');
  await clickEmpty(page);
  await page.mouse.move(5, 500);
  const col = columns(page).first();
  const corner = col.getByRole('button', { name: 'Resize container', exact: true });
  await expect(corner).toHaveCSS('opacity', '0');
  await col.hover();
  await expect(corner).toHaveCSS('opacity', '1');
  await col.locator('.column-header').click({ position: { x: 150, y: 10 } });
  await page.mouse.move(5, 500);
  await expect(col).toHaveClass(/selected/);
  await expect(corner).toHaveCSS('opacity', '1');
});

test('corners nest: a colored title row follows its card, and a card sits inside its container', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Checklist', { stayInTitle: true });
  await page.keyboard.type('Trip');
  await page.getByRole('button', { name: 'Color of selected cards and containers' }).click();
  await page.getByRole('group', { name: 'Colors' }).getByRole('button', { name: 'Tomato' }).click();
  await clickEmpty(page);
  await add(page, 'New container');
  const radius = async (l: Locator) => parseFloat(await css(l, 'border-top-left-radius'));
  const card = page.locator('.card.loose').first();
  expect(await radius(card.locator('.card-header'))).toBe((await radius(card)) - 1); // inside the 1px border
  expect(await radius(columns(page).first())).toBeGreaterThan(await radius(card));
});

test('the bottom-right controls are one family: the same height and corners', async ({ page }) => {
  const dock = page.locator('.corner-controls');
  const parts = [dock.locator('.dock-tools'), dock.getByRole('button', { name: 'Keyboard shortcuts' }), dock.getByRole('link', { name: 'Buy me a coffee' }), dock.getByRole('group', { name: 'Text size' }), dock.getByRole('group', { name: 'Zoom' })];
  const first = parts[0];
  for (const p of parts.slice(1)) {
    expect((await box(p)).height).toBe((await box(first)).height);
    expect(await css(p, 'border-top-left-radius')).toBe(await css(first, 'border-top-left-radius'));
  }
});

test('a dragged card lifts off the board: a deeper shadow than at rest', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Checklist', { stayInTitle: true });
  await page.keyboard.type('Trip');
  await clickEmpty(page);
  const card = page.locator('.card.loose').first();
  const b = await box(card);
  await page.mouse.move(b.x + b.width / 2, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 60, b.y + 60, { steps: 5 });
  await expect(card).toHaveClass(/dragging/);
  const blur = (shadow: string) => Math.max(0, ...[...shadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => Number(m[3])));
  const lifted = await card.evaluate((el) => getComputedStyle(el, '::before').boxShadow);
  expect(blur(lifted)).toBeGreaterThan(blur(await css(card, 'box-shadow')));
  await page.mouse.up();
});

test('a whole list dropped on another list’s Clean up line joins that list', async ({ page }) => {
  await page.evaluate(() => {
    const list = (id: string, x: number, text: string, done: boolean) => ({ id, kind: 'todo', color: null, collapsed: false, h: null, x, y: 100, w: 240, title: id, completedOpen: true, items: [{ id: `${id}-i`, text, done, children: [] }] });
    const board = { name: 'T', snap: true, cards: { a: list('a', 100, 'milk', true), b: list('b', 500, 'eggs', false) }, columns: {}, order: ['a', 'b'] };
    localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board }));
  });
  await page.reload();
  await fontsLoaded(page);
  const a = page.locator('[data-card-id="a"]');
  const from = await box(page.locator('[data-card-id="b"]'));
  const line = await box(a.getByRole('button', { name: 'Clean up', exact: true }));
  await page.mouse.move(from.x + from.width / 2, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2, { steps: 10 });
  await expect(a).toHaveClass(/append-target/);
  await page.mouse.up();
  await expect(page.locator('[data-card-id="b"]')).toHaveCount(0);
  await expect(a.locator('[data-item-id]')).toHaveCount(2);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });
  test('the resize mark always shows: there is no pointing at it first', async ({ page }) => {
    await add(page, 'New container');
    await clickEmpty(page);
    await expect(columns(page).first().getByRole('button', { name: 'Resize container', exact: true })).toHaveCSS('opacity', '1');
  });
});
