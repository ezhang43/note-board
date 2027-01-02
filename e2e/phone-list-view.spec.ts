import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { boardPos, fontsLoaded, holdAndDrag, holdAndMoveSteps, touch } from './helpers';

// Phone list view (owner request 2027-01-02): the List view button in the bottom bar shows the open board as a list,
// its containers and loose cards one under another in reading order, as wide as the screen. They are the board's own
// cards (tick, type, add), and no card moves on the board by looking at the list.

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

type Item = { id: string; text: string; done: boolean; children: Item[] };
const item = (id: string, text: string): Item => ({ id, text, done: false, children: [] });
const base = { color: null, collapsed: false, w: null, h: null };

/** In reading order: the container Weekend, the note n1, Groceries, the folded note n2, and the note n3 far to the right. */
const CARDS = {
  n1: { ...base, id: 'n1', kind: 'note', text: 'Call the bank', x: 400, y: 20 },
  t1: { ...base, id: 't1', kind: 'todo', title: 'Groceries', completedOpen: true, x: 400, y: 320, items: [item('milk', 'Milk'), item('eggs', 'Eggs'), item('tea', 'Tea')] },
  n2: { ...base, id: 'n2', kind: 'note', text: 'Folded away', x: 0, y: 560, collapsed: true },
  n3: { ...base, id: 'n3', kind: 'note', text: 'Far right', x: 1400, y: 580 },
  c1: { ...base, id: 'c1', kind: 'note', text: 'Pack bags', x: 0, y: 0 },
  c2: { ...base, id: 'c2', kind: 'todo', title: 'Bring', completedOpen: true, x: 0, y: 0, items: [item('tent', 'Tent'), item('lamp', 'Lamp')] },
};
const ORDER = ['n3', 't1', 'n2', 'w1', 'n1'];
const READING = ['w1', 'n1', 't1', 'n2', 'n3'];

async function seed(page: Page, o: { on?: boolean; extra?: number; cards?: object; order?: string[] } = {}) {
  const more = Object.fromEntries(Array.from({ length: o.extra ?? 0 }, (_, i) => [`x${i}`, { ...base, id: `x${i}`, kind: 'note', text: `Extra ${i}`, x: 0, y: 800 + i * 220 }]));
  const board = {
    name: 'Trip',
    snap: true,
    cards: { ...CARDS, ...more, ...o.cards },
    columns: { w1: { id: 'w1', title: 'Weekend', color: 'sky', collapsed: false, x: 0, y: 0, w: 300, h: null, cardIds: ['c1', 'c2'] } },
    order: [...ORDER, ...Object.keys(more), ...(o.order ?? [])],
  };
  await page.goto('/');
  await page.evaluate(
    ([b, on]) => {
      localStorage.setItem('note-board:v1', b);
      if (on) localStorage.setItem('note-board:list-view', '1');
    },
    [JSON.stringify({ version: 2, board }), o.on ? '1' : ''] as const,
  );
  await page.reload();
  await fontsLoaded(page);
}

const canvas = (page: Page) => page.getByTestId('canvas');
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Board actions' });
const button = (page: Page) => bar(page).getByRole('button', { name: 'List view' });
const card = (page: Page, id: string) => page.locator(`.canvas :is([data-card-id="${id}"], [data-col-id="${id}"])`);
const blocks = (page: Page) => page.locator('.world > :is([data-card-id], [data-col-id])');
/** The ids of the blocks, from the top of the screen down. */
const shown = (page: Page) =>
  blocks(page).evaluateAll((els) => [...els].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((e) => (e as HTMLElement).dataset.cardId ?? (e as HTMLElement).dataset.colId));
/** Every block's place as it is saved. */
const places = (page: Page) =>
  page.evaluate(() => {
    const ws = JSON.parse(localStorage.getItem('note-board:v1')!);
    const b = ws.boards ? ws.boards[ws.home] : ws.board;
    return Object.fromEntries(b.order.map((id: string) => [id, [(b.cards[id] ?? b.columns[id]).x, (b.cards[id] ?? b.columns[id]).y]]));
  }) as Promise<Record<string, [number, number]>>;
const scrolled = (page: Page) => canvas(page).evaluate((e) => e.scrollTop);
const camera = (page: Page) => canvas(page).evaluate((e) => [e.dataset.panX, e.dataset.panY]);
const mid = async (page: Page, sel: string) => {
  const b = (await page.locator(sel).boundingBox())!;
  return { x: b.x + Math.min(60, b.width / 2), y: b.y + b.height / 2 };
};
const inView = async (page: Page, id: string) => {
  const b = (await card(page, id).boundingBox())!;
  const c = (await canvas(page).boundingBox())!;
  return b.y >= c.y - 1 && b.y + b.height <= c.y + c.height + 1;
};
async function addFromBar(page: Page, name: string) {
  await bar(page).getByRole('button', { name: 'Add', exact: true }).tap();
  await page.getByRole('menuitem', { name, exact: true }).tap();
}

// The config starts every other test with the List button off; these two start as a new device does.
test.describe('on a phone that never pressed the button', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('note-board:tour-done', '1')));

  test('a board opens as a list, and the button, which says List, gives the board back', async ({ page }) => {
    await seed(page);
    await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page)).toHaveText('List');
    expect(await shown(page)).toEqual(READING);
    await button(page).tap();
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
    await page.reload();
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  });
});

test('the List view button shows the board as a list in reading order, and the board again', async ({ page }) => {
  await seed(page);
  const before = await places(page);
  const cam = await camera(page);
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  await button(page).tap();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await shown(page)).toEqual(READING);
  let bottom = 52;
  for (const id of READING) {
    const b = (await card(page, id).boundingBox())!;
    expect(b.x).toBe(12);
    expect(b.width).toBe(366); // the screen, less 12px on each side
    expect(b.y).toBeGreaterThanOrEqual(bottom + 11);
    bottom = b.y + b.height;
  }
  expect((await card(page, 'n2').boundingBox())!.height).toBe(60); // still folded
  await button(page).tap();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas(page)).not.toHaveClass(/as-list/);
  expect(await boardPos(card(page, 't1'))).toEqual({ x: 400, y: 320 });
  expect(await camera(page)).toEqual(cam);
  expect(await places(page)).toEqual(before);
});

test('cards in the list are the real ones: tick, type, fold, undo', async ({ page }) => {
  await seed(page, { on: true });
  await page.getByRole('checkbox', { name: /Milk/ }).first().tap();
  await expect(page.getByRole('checkbox', { name: /Milk/ }).first()).toBeChecked();
  await card(page, 'n1').getByLabel('Note text').tap();
  await page.keyboard.press('End');
  await page.keyboard.type(' today');
  await expect(card(page, 'n1').getByLabel('Note text')).toHaveValue('Call the bank today');
  await expect(card(page, 'n1')).toHaveClass(/selected/);
  await card(page, 'n2').tap();
  await card(page, 'n2').getByRole('button', { name: 'Expand card' }).tap();
  await expect(card(page, 'n2').getByLabel('Note text')).toBeVisible();
  await bar(page).getByRole('button', { name: 'Undo' }).tap();
  await expect(card(page, 'n2')).toHaveClass(/collapsed/);
  await button(page).tap();
  await expect(card(page, 'n1').getByLabel('Note text')).toHaveValue('Call the bank today');
});

const swipe = async (page: Page, x: number, from: number, to: number) => {
  await touch(page, [{ type: 'touchStart', p: { x, y: from } }, ...Array.from({ length: 10 }, (_, i) => ({ type: 'touchMove' as const, p: { x, y: from + ((to - from) * (i + 1)) / 10 }, wait: 16 })), { type: 'touchEnd' }]);
  await page.waitForTimeout(150);
};

test('a swipe scrolls the list: nothing is selected or moved, and the cursor stays in the text', async ({ page }) => {
  await seed(page, { on: true, extra: 8 });
  const before = await places(page);
  const cam = await camera(page);
  await swipe(page, 120, 700, 200); // over the cards
  await expect.poll(() => scrolled(page)).toBeGreaterThan(300);
  await swipe(page, 5, 300, 500); // beside them
  expect(await camera(page)).toEqual(cam);
  expect(await places(page)).toEqual(before);
  await expect(page.locator('.canvas .selected')).toHaveCount(0);
  // A tap on a card selects it, a tap between the cards lets go.
  await card(page, 'x2').scrollIntoViewIfNeeded();
  const b = (await card(page, 'x2').boundingBox())!;
  await page.touchscreen.tap(b.x + 100, b.y + 8);
  await expect(card(page, 'x2')).toHaveClass(/selected/);
  await page.touchscreen.tap(5, b.y + 8);
  await expect(page.locator('.canvas .selected')).toHaveCount(0);
  // While typing, a swipe beside or over the cards leaves the cursor where it is; a tap between them puts the keyboard away.
  const text = card(page, 'x2').getByLabel('Note text');
  await text.tap();
  await expect(text).toBeFocused();
  const at = await scrolled(page);
  await swipe(page, 5, 500, 420);
  await swipe(page, 200, 500, 420);
  expect(await scrolled(page)).toBeGreaterThan(at + 80);
  await expect(text).toBeFocused();
  await page.touchscreen.tap(5, 400);
  await expect(text).not.toBeFocused();
});

for (const kind of ['Note', 'Checklist', 'Container', 'Sub-board']) {
  test(`a new ${kind} goes at the end of the list, in view`, async ({ page }) => {
    await seed(page, { on: true, extra: 6 });
    const before = await places(page);
    await addFromBar(page, kind);
    await expect(blocks(page)).toHaveCount(READING.length + 7);
    const ids = await shown(page);
    const id = ids[ids.length - 1]!;
    expect(Object.keys(before)).not.toContain(id);
    await expect.poll(() => inView(page, id)).toBe(true);
    if (kind !== 'Sub-board') await expect(card(page, id).locator('input:focus, textarea:focus')).toHaveCount(1);
    await expect.poll(() => places(page)).toMatchObject(before); // everything else stays where it was
    // On the board it is right under the lowest card, at its usual width.
    await button(page).tap();
    const at = await boardPos(card(page, id));
    expect(at.y).toBeGreaterThan(800 + 5 * 220);
    expect(at.y).toBeLessThan(800 + 6 * 220 + 200);
    expect(await card(page, id).evaluate((e) => (e as HTMLElement).offsetWidth)).toBe(kind === 'Container' ? 280 : 240);
  });
}

test('with a container selected, a new card goes into it, as on the board', async ({ page }) => {
  await seed(page, { on: true });
  await card(page, 'w1').locator('.column-header').tap({ position: { x: 8, y: 8 } });
  await expect(card(page, 'w1')).toHaveClass(/selected/);
  await addFromBar(page, 'Note');
  await expect(card(page, 'w1').locator('[data-card-id]')).toHaveCount(3);
});

test('typing in the list makes room on the board as usual, and only what is in the way moves', async ({ page }) => {
  await seed(page, { on: true });
  const before = await places(page);
  await card(page, 'n1').getByLabel('Note text').tap();
  await page.keyboard.press('End');
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(`line ${i}`);
  }
  await expect(card(page, 'n1').getByLabel('Note text')).toBeFocused();
  await expect.poll(async () => (await places(page)).t1[1]).toBeGreaterThan(320); // Groceries is under it
  const after = await places(page);
  for (const id of ['w1', 'n1', 'n2', 'n3']) expect(after[id], id).toEqual(before[id]);
  await button(page).tap();
  const [n1, t1] = [(await card(page, 'n1').boundingBox())!, (await card(page, 't1').boundingBox())!];
  expect(t1.y).toBeGreaterThan(n1.y + n1.height);
  await page.waitForTimeout(400);
  expect(await places(page)).toEqual(after); // drawing the board moves nothing more
});

test('kept for the next visit and for every board; a board opened in the list starts at its top', async ({ page }) => {
  await seed(page, { extra: 8 });
  await button(page).tap();
  const before = await places(page);
  await page.reload();
  await fontsLoaded(page);
  expect(await shown(page)).toEqual([...READING, ...Array.from({ length: 8 }, (_, i) => `x${i}`)]);
  await expect.poll(() => places(page)).toEqual(before);
  await addFromBar(page, 'Sub-board');
  const sub = card(page, (await shown(page)).at(-1)!);
  expect(await scrolled(page)).toBeGreaterThan(0);
  await sub.getByRole('button', { name: /^Open/ }).tap();
  // A new board is empty: its template picks show as usual. With a card on it, it is a list too.
  await expect(page.locator('.empty-start-inner')).toBeVisible();
  await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
  await addFromBar(page, 'Note');
  await expect(canvas(page)).toHaveClass(/as-list/);
  expect(await scrolled(page)).toBe(0);
});

test('an item held and moved changes places in its list, also into another one; held cards stay put', async ({ page }) => {
  await seed(page, { on: true });
  const texts = (id: string) => card(page, id).getByLabel('Item text').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value).filter(Boolean));
  await holdAndDrag(page, await mid(page, '.canvas [data-item-id="milk"]'), await mid(page, '.canvas [data-item-id="tea"]').then((p) => ({ ...p, y: p.y + 6 })));
  await expect.poll(() => texts('t1')).toEqual(['Eggs', 'Tea', 'Milk']);
  expect(await scrolled(page)).toBe(0);
  await holdAndDrag(page, await mid(page, '.canvas [data-item-id="eggs"]'), await mid(page, '.canvas [data-item-id="lamp"]').then((p) => ({ ...p, y: p.y + 6 })));
  await expect.poll(() => texts('c2')).toEqual(['Tent', 'Lamp', 'Eggs']);
  const before = await places(page);
  const b = (await card(page, 'n1').boundingBox())!;
  await holdAndDrag(page, { x: b.x + 120, y: b.y + 8 }, { x: b.x + 120, y: b.y + 260 });
  await page.waitForTimeout(300);
  expect(await places(page)).toEqual(before);
  expect(await shown(page)).toEqual(READING);
});

test('search brings its match into view in the list', async ({ page }) => {
  await seed(page, { on: true, extra: 10 });
  await bar(page).getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Search' }).tap();
  await page.keyboard.type('Extra 9');
  await expect.poll(() => inView(page, 'x9')).toBe(true);
  expect(await scrolled(page)).toBeGreaterThan(500);
});

test('the last lines can be scrolled clear of the keyboard bar while typing', async ({ page }) => {
  await seed(page, { on: true });
  await card(page, 'n3').getByLabel('Note text').tap();
  const room = () => page.locator('.world').evaluate((e) => parseFloat(getComputedStyle(e).paddingBottom));
  await expect.poll(room).toBeGreaterThan(56 + 40);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect.poll(room).toBe(56);
});

test('a picture of the board is the same from the list', async ({ page }) => {
  await seed(page);
  const size = async () => {
    const waiting = page.waitForEvent('download');
    await bar(page).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('button', { name: 'File', exact: true }).tap();
    await page.getByRole('menuitem', { name: 'Download as picture (PNG)' }).tap();
    const bytes = readFileSync((await (await waiting).path())!);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  };
  const board = await size();
  await button(page).tap();
  await expect(canvas(page)).toHaveClass(/as-list/);
  expect(await size()).toEqual(board);
  await expect(canvas(page)).toHaveClass(/as-list/);
  expect(await shown(page)).toEqual(READING);
});

test('an empty board shows its template picks; a wide window shows the board', async ({ page }) => {
  await page.goto('/');
  await button(page).tap();
  await expect(page.locator('.empty-start-inner')).toBeVisible();
  await seed(page, { on: true });
  await expect(canvas(page)).toHaveClass(/as-list/);
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(canvas(page)).not.toHaveClass(/as-list/);
  expect(await boardPos(card(page, 't1'))).toEqual({ x: 400, y: 320 });
});

// Found by the code review (2027-01-02).

test('left alone, the list measures nothing: cards far down stay undrawn', async ({ page }) => {
  // Four lines of 24.8px: heights that are not whole pixels, which a card kept undrawn at a whole number changes by a hair.
  const long = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`y${i}`, { ...base, id: `y${i}`, kind: 'note', text: 'one\ntwo\nthree\nfour', x: 0, y: 900 + i * 240 }]));
  await seed(page, { on: true, cards: long, order: Object.keys(long) });
  await expect.poll(() => page.locator('.world > [data-far]').count()).toBeGreaterThan(3);
  await page.waitForTimeout(300);
  const measured = await page.locator('.world').evaluate(async (world) => {
    let n = 0;
    const mo = new MutationObserver((all) => (n += all.length));
    mo.observe(world, { attributes: true, attributeFilter: ['class', 'data-far'], subtree: true });
    await new Promise((r) => setTimeout(r, 500));
    mo.disconnect();
    return n;
  });
  expect(measured).toBe(0);
});

test('an item held at the bottom edge scrolls the list to its end and no further', async ({ page }) => {
  await seed(page, { on: true, extra: 4 });
  const from = await mid(page, '.canvas [data-item-id="tent"]');
  const c = (await canvas(page).boundingBox())!;
  await touch(page, holdAndMoveSteps(from, { x: 195, y: c.y + c.height - 2 }));
  await expect.poll(() => scrolled(page)).toBeGreaterThan(200);
  await page.waitForTimeout(1200);
  const end = await page.locator('.world').evaluate((w) => (w as HTMLElement).offsetHeight - w.parentElement!.clientHeight);
  expect(await scrolled(page)).toBe(end);
  await touch(page, [{ type: 'touchEnd' }]);
});

test('an item moved straight down along the side of the screen scrolls the list too', async ({ page }) => {
  await seed(page, { on: true, extra: 4 });
  const row = (await page.locator('.canvas [data-item-id="tent"]').boundingBox())!;
  const c = (await canvas(page).boundingBox())!;
  const x = 390 - 30; // closer to the side than the strip that moves the board
  await touch(page, holdAndMoveSteps({ x, y: row.y + row.height / 2 }, { x, y: c.y + c.height - 10 }));
  await expect.poll(() => scrolled(page)).toBeGreaterThan(100);
  await touch(page, [{ type: 'touchEnd' }]);
});

test('search shows a match in the last card above the keyboard', async ({ page }) => {
  await page.addInitScript(() => {
    // A keyboard that covers the page, as on an iPhone.
    const fake = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
    (window as unknown as { keyboard: (h: number) => void }).keyboard = (h) => {
      fake.height = window.innerHeight - h;
      fake.dispatchEvent(new Event('resize'));
    };
  });
  await seed(page, { on: true, extra: 3 });
  await bar(page).getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Search' }).tap();
  await page.evaluate(() => (window as unknown as { keyboard: (h: number) => void }).keyboard(330));
  await page.keyboard.type('Extra 2');
  const text = card(page, 'x2').getByLabel('Note text');
  await expect.poll(async () => (await text.boundingBox())!.y + 30).toBeLessThan(844 - 330);
});

test.describe('in a narrow window used with a mouse', () => {
  test.use({ hasTouch: false, isMobile: false });
  test('a dragged item’s label stays beside the pointer after the list has scrolled', async ({ page }) => {
    await seed(page, { on: true, extra: 6 });
    await canvas(page).evaluate((e) => (e.scrollTop = 60));
    const g = (await page.locator('.canvas [data-item-id="tent"] .item-grip').boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(150, g.y + 80, { steps: 8 });
    const ghost = (await page.getByTestId('item-ghost').boundingBox())!;
    expect(Math.abs(ghost.y - (g.y + 80 + 10))).toBeLessThan(6);
    await page.mouse.up();
  });
});

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 320, height: 568 } });
  test('the five buttons and the list fit', async ({ page }) => {
    await seed(page, { on: true });
    for (const b of await bar(page).getByRole('button').all()) {
      const r = (await b.boundingBox())!;
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(320);
      expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
    }
    expect((await card(page, 'w1').boundingBox())!.width).toBe(296);
    // Every text box, tick box and shown button is inside its card.
    const out = await canvas(page).evaluate((e) => [...e.querySelectorAll('input, textarea, button')].filter((x) => x.checkVisibility({ visibilityProperty: true }) && x.getBoundingClientRect().right > 308).length);
    expect(out).toBe(0);
  });
});
