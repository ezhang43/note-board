import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, box, clickEmpty, columns, fontsLoaded, freshBoardEachTest, more, toggleDark } from './helpers';

// The board's finish (owner request, 2026-12-26: "make it more fidelity and high quality? It feels a bit clunky and
// cheap at the moment"): a toolbar without a box round every button, one family of corners and shadows, and rows that
// never jump. (Its colors and type are Honey Block's, picked the same day: honey-block.spec.ts.)

freshBoardEachTest();

const css = (l: Locator, prop: string) => l.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
const CLEAR = 'rgba(0, 0, 0, 0)';
/** Where each button's words start. */
const wordStarts = (rows: Locator) =>
  rows.evaluateAll((els) =>
    els.map((el) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let words = walk.nextNode();
      while (words && !words.textContent?.trim()) words = walk.nextNode();
      const range = document.createRange();
      range.selectNodeContents(words!);
      return Math.round(range.getBoundingClientRect().left * 10) / 10;
    }),
  );

async function seedList(page: Page, o: { w: number; title: string; ticked: number[]; inColumn?: boolean; colW?: number }) {
  await page.evaluate((o) => {
    const items = ['Socks', 'Toothbrush', 'Charger'].map((text, i) => ({ id: `i${i}`, text, done: o.ticked.includes(i), children: [] as never[] }));
    const list = { id: 't1', kind: 'todo', color: null, collapsed: false, h: null, x: 100, y: 100, w: o.w, title: o.title, completedOpen: true, items };
    const col = { id: 'c1', title: 'Trip', x: 100, y: 100, w: o.colW ?? 280, h: null, color: null, collapsed: false, cardIds: ['t1'] };
    const board = o.inColumn
      ? { name: 'T', snap: true, cards: { t1: list }, columns: { c1: col }, order: ['c1'] }
      : { name: 'T', snap: true, cards: { t1: list }, columns: {}, order: ['t1'] };
    localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board }));
  }, o);
  await page.reload();
  await fontsLoaded(page);
  await page.mouse.move(0, 0);
}

test('toolbar buttons have no box until pointed at; the Add buttons sit in one group; Share is the only other filled one', async ({ page }) => {
  await page.goto('/?signed-in&demo-user=Finish');
  await fontsLoaded(page);
  await page.mouse.move(700, 600);
  const bar = page.locator('header.toolbar');
  for (const name of ['Undo (Ctrl+Z)', 'Redo (Ctrl+Y)', 'Color of selected cards and containers', 'Arrange', 'Clean up', 'More']) {
    const b = bar.getByRole('button', { name, exact: true });
    expect(await css(b, 'border-top-color'), `${name}: border`).toBe(CLEAR);
    expect(await css(b, 'background-color'), `${name}: fill`).toBe(CLEAR);
  }
  const group = bar.getByRole('group', { name: 'Add' });
  for (const name of ['Note', 'Checklist', 'New container', 'Brain dump']) await expect(group.getByRole('button', { name, exact: true })).toBeVisible();
  expect(await css(group, 'background-color')).not.toBe(CLEAR);
  expect(await css(bar.getByRole('button', { name: 'Share', exact: true }), 'background-color')).toBe('rgb(255, 251, 241)');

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

    // Under the last row, its words lined up with the items' text, inside the card.
    const words = await clean.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().left;
    });
    const text = await rows.last().getByRole('textbox').evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));
    expect(Math.abs(words - text)).toBeLessThanOrEqual(1);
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
  expect(await radius(card.locator('.card-header'))).toBe(await radius(card)); // it covers the card's top, edge to edge
  expect(await radius(columns(page).first())).toBeGreaterThan(await radius(card));
});

test('the bottom-right controls are one family: the same height and corners (the ? and the coffee cup are in ⋯ now)', async ({ page }) => {
  const dock = page.locator('.corner-controls');
  await expect(dock.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  await expect(dock.getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(0);
  const parts = [dock.locator('.dock-tools'), dock.getByRole('group', { name: 'Text size' }), dock.getByRole('group', { name: 'Zoom' })];
  const first = parts[0];
  for (const p of parts.slice(1)) {
    expect((await box(p)).height).toBe((await box(first)).height);
    expect(await css(p, 'border-top-left-radius')).toBe(await css(first, 'border-top-left-radius'));
  }
});

test('a container title sits in the middle of the room above its cards, and in the middle of the container once it collapses', async ({ page }) => {
  await seedList(page, { w: 240, title: 'Packing', ticked: [], inColumn: true });
  const col = columns(page).first();
  const title = col.getByLabel('Container title');
  const middle = async () => (await box(title)).y + (await box(title)).height / 2;
  const open = await middle();
  const above = open - (await box(col)).y;
  const below = (await box(col.locator('.card'))).y - open;
  expect(Math.abs(above - below)).toBeLessThanOrEqual(5);
  // Its three buttons are one set: the same middle line as the title, and the same ink.
  await col.locator('.column-header').hover();
  const buttons = ['Add a checklist', 'Collapse container', 'Delete container and its cards'].map((name) => col.getByRole('button', { name, exact: true }));
  for (const b of buttons) expect((await box(b)).y + (await box(b)).height / 2).toBeCloseTo(open, 0);
  expect(await css(buttons[0], 'color')).toBe(await css(buttons[2], 'color'));
  await buttons[1].click();
  await expect(col).toHaveClass(/collapsed/);
  // A collapsed container is taller than its title row, so the title moves a little; the arrow stays under the pointer, to open it again.
  expect(await middle()).toBe((await box(col)).y + (await box(col)).height / 2);
  const arrow = await box(col.getByRole('button', { name: 'Expand container', exact: true }));
  expect(open).toBeGreaterThan(arrow.y);
  expect(open).toBeLessThan(arrow.y + arrow.height);
});

for (const w of [280, 240]) {
  test(`the question before deleting a ${w}px container keeps each button's words on one line`, async ({ page }) => {
    await seedList(page, { w: 240, title: 'Packing', ticked: [], inColumn: true, colW: w });
    const col = columns(page).first();
    await col.locator('.column-header').hover();
    await col.getByRole('button', { name: 'Delete container and its cards', exact: true }).click();
    const ask = col.getByRole('alertdialog');
    const frame = await box(ask);
    for (const name of ['Keep container', 'Delete container']) {
      const b = ask.getByRole('button', { name, exact: true });
      const lines = await b.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      });
      expect(lines, name).toBe(1);
      const r = await box(b);
      expect(r.x).toBeGreaterThan(frame.x);
      expect(r.x + r.width).toBeLessThan(frame.x + frame.width);
    }
  });
}

test('every toolbar menu hangs just clear of the toolbar, all by the same step', async ({ page }) => {
  await page.goto('/?signed-in&demo-user=Finish');
  await fontsLoaded(page);
  const bar = page.locator('header.toolbar');
  const line = (await box(bar)).y + (await box(bar)).height;
  for (const [name, menu] of [
    ['Boards', '.boards-menu'],
    ['Color of selected cards and containers', '.colour-menu'],
    ['Arrange', '.file-menu'],
    ['Share', '.share-panel'],
    ['More', '.toolbar-more'],
  ]) {
    await bar.getByRole('button', { name, exact: true }).click();
    const gap = (await box(page.locator(menu))).y - line;
    expect(gap, name).toBeGreaterThanOrEqual(5);
    expect(gap, name).toBeLessThanOrEqual(7);
    await page.keyboard.press('Escape');
    await expect(page.locator(menu)).toHaveCount(0);
  }
});

test('a menu is a plain list: ⋯ has no box in its box, one thin line between its groups and none between rows, and the Boards rows start on one line', async ({ page }) => {
  await page.goto('/?signed-in&demo-user=Finish');
  await fontsLoaded(page);
  const bar = page.locator('header.toolbar');
  await bar.getByRole('button', { name: 'Arrange', exact: true }).click();
  const arrangeRow = page.locator('.file-menu > button').first();
  const like = { corner: await css(arrangeRow, 'border-top-left-radius'), weight: '400' };
  await page.keyboard.press('Escape');
  for (const width of [1440, 1024]) { // under 1180px more rows fold into it, some of them with a menu of their own
    await page.setViewportSize({ width, height: 800 });
    const menu = await more(page);
    const groups = menu.locator('.phone-rows');
    expect(await groups.evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopWidth))).toEqual(['0px', ...Array((await groups.count()) - 1).fill('1px')]);
    const rows = menu.locator('.phone-rows > *');
    expect(await rows.evaluateAll((els) => els.filter((el) => getComputedStyle(el).borderTopWidth !== '0px').length), `lines at ${width}px`).toBe(0);
    const row = menu.getByRole('button', { name: 'Version history', exact: true });
    expect({ corner: await css(row, 'border-top-left-radius'), weight: await css(row, 'font-weight') }).toEqual(like);
    expect(new Set(await wordStarts(menu.locator('.phone-rows .tb-button'))).size, `words on one line at ${width}px`).toBe(1);
    // The rows that open a menu of their own say so with an arrow, all in one column.
    const carets = [...(width < 1180 ? ['Arrange'] : []), 'File', 'Appearance'].map((name) => menu.getByRole('button', { name, exact: true }).locator('svg').last());
    const at = await Promise.all(carets.map(async (c) => (await box(c)).x));
    expect(new Set(at).size, `arrows in one column at ${width}px`).toBe(1);
    await page.keyboard.press('Escape');
  }
  await bar.getByRole('button', { name: 'Boards', exact: true }).click();
  const boards = page.getByRole('menu', { name: 'Boards' });
  const top = await box(boards.locator('.boards-open').first());
  expect((await box(boards.getByRole('menuitem', { name: 'New board', exact: true }))).x).toBe(top.x);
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

for (const theme of ['light', 'dark'] as const) {
  test(`a dragged card swaps its selection glow for the lifted shadow (${theme})`, async ({ page }) => {
    if (theme === 'dark') await toggleDark(page);
    await clickEmpty(page);
    await add(page, 'Checklist', { stayInTitle: true });
    await page.keyboard.type('Trip');
    await clickEmpty(page);
    const card = page.locator('.card.loose').first();
    const b = await box(card);
    await page.mouse.click(b.x + b.width / 2, b.y + 8);
    await expect(card).toHaveClass(/selected/);
    expect(await css(card, 'box-shadow')).not.toBe('none');
    await page.mouse.move(b.x + b.width / 2, b.y + 8);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 60, b.y + 60, { steps: 5 });
    await expect(card).toHaveClass(/dragging/);
    await expect(card).toHaveCSS('box-shadow', 'none');
    await page.mouse.up();
  });
}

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

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('the ⋯ sheet draws a line between every two rows of a group, not only beside some of them', async ({ page }) => {
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    const groups = page.getByRole('dialog', { name: 'More' }).locator('.phone-rows');
    await expect(groups).toHaveCount(2);
    const lines = await groups.evaluateAll((els) => els.map((g) => [...g.children].map((row) => getComputedStyle(row).borderTopWidth)));
    for (const group of lines) {
      expect(group.length).toBeGreaterThan(1);
      expect(group).toEqual(group.map((_, i) => (i === 0 ? '0px' : '1px')));
    }
    for (const group of await groups.all()) expect(new Set(await wordStarts(group.locator('.tb-button'))).size).toBe(1);
    // A− / A+ lies as flat in the sheet as the rows and tiles around it (on the board its pill floats).
    await expect(page.getByRole('dialog', { name: 'More' }).getByRole('group', { name: 'Text size' })).toHaveCSS('box-shadow', 'none');
  });
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });
  test('the resize mark always shows: there is no pointing at it first', async ({ page }) => {
    await add(page, 'New container');
    await clickEmpty(page);
    await expect(columns(page).first().getByRole('button', { name: 'Resize container', exact: true })).toHaveCSS('opacity', '1');
  });
});
