import { expect, test, type Locator, type Page } from '@playwright/test';
import { box, columns, fontsLoaded, freshBoardEachTest } from './helpers';

// Owner report, 2027-01-01: "for a given container or checklist on the board, there seems to be UI overlap for the focus
// pop out and the minimize/collapse". The Focus button sat at a fixed spot while the collapse arrow and trash can grow with
// the text size, so from 130% it lay over the arrow. It now sits in the button row, before the other buttons, at every size.
// And the same day: "for a container, the title, when collapsed, should be middle indented just like checklists are".

const list = (id: string, more = {}) => ({ id, kind: 'todo', title: 'Weekly shopping list', items: [{ id: `${id}-1`, text: 'Milk', done: false, children: [] }], collapsed: false, x: 100, y: 100, w: 280, h: null, ...more });
const note = (id: string, more = {}) => ({ id, kind: 'note', text: 'A note with a rather long first line of text', color: null, collapsed: false, x: 100, y: 100, w: 280, h: 120, ...more });
const container = (id: string, title: string, cardIds: string[], more = {}) => ({ id, title, x: 100, y: 100, w: 280, h: null, color: null, collapsed: false, cardIds, ...more });

async function seed(page: Page, board: { cards?: object; columns?: object; order: string[] }) {
  await page.evaluate((b) => localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board: { name: 'T', snap: true, cards: {}, columns: {}, ...b } })), board);
  await page.reload();
  await fontsLoaded(page);
}

const larger = (page: Page) => page.getByRole('button', { name: 'Larger text' });
const scale = (page: Page) => page.locator('.card, .column').first().evaluate((el) => Number(getComputedStyle(el).getPropertyValue('--fs') || 1));

/** Every drawn button of a card's header, by name, with its box. */
const headerButtons = (card: Locator) =>
  card.locator('.card-header').evaluate((header) =>
    [...header.querySelectorAll('button')].flatMap((b) => {
      const r = b.getBoundingClientRect();
      return r.width && r.height ? [{ name: b.getAttribute('aria-label') ?? '', x: r.x, y: r.y, right: r.right, bottom: r.bottom }] : [];
    }),
  );

/** No two header buttons share any of their drawn boxes, and none sticks out of the card. */
async function expectClear(card: Locator, what: string) {
  const buttons = await headerButtons(card);
  const c = await box(card);
  for (const [i, a] of buttons.entries()) {
    expect(a.x, `${what}: ${a.name} starts inside the card`).toBeGreaterThanOrEqual(c.x);
    expect(a.right, `${what}: ${a.name} ends inside the card`).toBeLessThanOrEqual(c.x + c.width);
    for (const b of buttons.slice(i + 1)) {
      const apart = a.right <= b.x + 0.5 || b.right <= a.x + 0.5 || a.bottom <= b.y + 0.5 || b.bottom <= a.y + 0.5;
      expect(apart, `${what}: ${a.name} and ${b.name} are apart`).toBe(true);
    }
  }
  return buttons.map((b) => b.name);
}

test.describe('the Focus button and the collapse arrow', () => {
  freshBoardEachTest();

  test('never overlap, on lists and notes, open and collapsed, loose and in a container, at every text size', async ({ page }) => {
    const all: Record<string, object> = {
      list: list('list'),
      narrowList: list('narrowList', { w: 200, y: 300 }),
      shutList: list('shutList', { collapsed: true, y: 500 }),
      narrowShutList: list('narrowShutList', { w: 200, collapsed: true, y: 600 }),
      note: note('note', { x: 500 }),
      narrowNote: note('narrowNote', { w: 200, x: 500, y: 300 }),
      timedNote: note('timedNote', { w: 220, x: 500, y: 450, estimate: 90 }),
      shutNote: note('shutNote', { w: 200, h: null, collapsed: true, x: 500, y: 600 }),
      inList: list('inList', { w: null }),
      inShutList: list('inShutList', { w: null, collapsed: true }),
      inNote: note('inNote', { w: null, h: null }),
      // In the narrowest container, with an estimate beside the buttons: no room left at 200%.
      inTimedNote: note('inTimedNote', { w: null, h: null, collapsed: true, estimate: 90 }),
    };
    const columns = { c: container('c', 'Weekend', ['inList', 'inShutList', 'inNote'], { x: 900 }), d: container('d', 'Narrow', ['inTimedNote'], { x: 900, y: 700, w: 240 }) };
    await seed(page, { cards: all, columns, order: [...Object.keys(all).filter((k) => !k.startsWith('in')), 'c', 'd'] });
    for (let step = 0; step < 12; step++) {
      const at = await scale(page);
      for (const id of Object.keys(all)) {
        const names = await expectClear(page.locator(`[data-card-id="${id}"]`), `${id} at ${at}`);
        // Hidden only above 200%, or on a card too narrow to hold it beside a time estimate.
        if (at <= 2 && !['narrowNote', 'timedNote', 'inTimedNote'].includes(id)) expect(names, `${id} at ${at}`).toContain('Focus card');
        if (at <= 1.15) expect(names, `${id} at ${at}`).toContain('Focus card');
      }
      if ((await larger(page).getAttribute('aria-disabled')) === 'true') break;
      await larger(page).click();
    }
  });

  test('on a collapsed loose card it sits in the free room beside the preview, off the words', async ({ page }) => {
    const all: Record<string, object> = { a: list('a', { collapsed: true }), b: list('b', { collapsed: true, w: 200, y: 220 }), n: note('n', { collapsed: true, h: null, w: 240, y: 340 }) };
    await seed(page, { cards: all, order: Object.keys(all) });
    for (const size of [1, 1.3, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      for (const id of Object.keys(all)) {
        const card = page.locator(`[data-card-id="${id}"]`);
        const focus = await box(card.getByRole('button', { name: 'Focus card' }));
        const words = await card.locator('.card-meta').evaluate((el) => el.getBoundingClientRect().x + parseFloat(getComputedStyle(el).paddingLeft));
        expect(focus.x + focus.width, `${id} at ${size}`).toBeLessThanOrEqual(words);
        expect(focus.x, `${id} at ${size}`).toBeGreaterThanOrEqual((await box(card)).x + 6);
      }
    }
  });

  test('a click on each does its own job at 200% text', async ({ page }) => {
    await seed(page, { cards: { a: list('a') }, order: ['a'] });
    while ((await scale(page)) < 2) await larger(page).click();
    const card = page.locator('[data-card-id="a"]');
    await card.hover();
    await card.getByRole('button', { name: 'Focus card' }).click();
    const modal = page.getByRole('dialog', { name: /Focus/ });
    await expect(modal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await card.hover();
    await card.getByRole('button', { name: 'Collapse card' }).click();
    await expect(card).toHaveClass(/collapsed/);
    await expect(modal).toHaveCount(0);
  });

  test('an open note can still be dragged by the middle of its empty top row: the button is off it at every text size', async ({ page }) => {
    await seed(page, { cards: { a: note('a', { w: 240 }) }, order: ['a'] });
    const card = page.locator('[data-card-id="a"]');
    const at = await box(card);
    await page.mouse.move(at.x + at.width / 2, at.y + 14);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2 + 60, at.y + 80, { steps: 5 });
    await expect(card).toHaveClass(/dragging/);
    await page.mouse.up();
    for (const size of [1, 1.15, 1.3, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      await card.hover();
      const c = await box(card);
      const f = await box(card.getByRole('button', { name: 'Focus card' }));
      expect(c.x + c.width / 2 - (f.x + f.width), `at ${size}`).toBeGreaterThanOrEqual(8);
    }
  });

  test('the Focus button takes no room: a list is as tall, and its title as wide, as before it is pointed at', async ({ page }) => {
    await seed(page, { cards: { a: list('a', { w: 240 }) }, order: ['a'] });
    const card = page.locator('[data-card-id="a"]');
    const title = card.getByLabel('List title');
    const before = [await box(card), await box(title)];
    await card.hover();
    await expect(card.getByRole('button', { name: 'Focus card' })).toHaveCSS('opacity', '1');
    expect([await box(card), await box(title)]).toEqual(before);
    // The title still runs all the way to the collapse arrow.
    const arrow = await box(card.getByRole('button', { name: 'Collapse card' }));
    expect(arrow.x - (before[1].x + before[1].width)).toBeLessThanOrEqual(5);
  });

  test('it steps aside while the title is typed in, so it never lies over the letters', async ({ page }) => {
    await seed(page, { cards: { a: list('a', { w: 240 }) }, order: ['a'] });
    const card = page.locator('[data-card-id="a"]');
    const focus = card.getByRole('button', { name: 'Focus card' });
    await card.hover();
    await expect(focus).toBeVisible();
    await card.getByLabel('List title').focus();
    await expect(focus).toBeHidden();
    await page.keyboard.press('Escape');
    await card.hover();
    await expect(focus).toBeVisible();
  });
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });
  freshBoardEachTest();

  test('no header button’s press area covers another header button', async ({ page }) => {
    const all: Record<string, object> = { a: list('a'), b: note('b', { y: 300, estimate: 30 }), c: list('c', { y: 500, collapsed: true }) };
    await seed(page, { cards: all, order: Object.keys(all) });
    for (const size of [1, 1.5, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      for (const id of Object.keys(all)) {
        const card = page.locator(`[data-card-id="${id}"]`);
        await card.locator('.card-header').tap({ position: { x: 6, y: 20 } });
        await expect(card).toHaveClass(/selected/);
        const wrong = await card.locator('.card-header').evaluate((header) =>
          [...header.querySelectorAll('button')].flatMap((b) => {
            const r = b.getBoundingClientRect();
            if (!r.width) return [];
            const points = [[r.x + 1, r.y + r.height / 2], [r.right - 1, r.y + r.height / 2], [r.x + r.width / 2, r.y + r.height / 2]];
            return points.filter(([x, y]) => document.elementFromPoint(x, y)?.closest('button') !== b).map(([x]) => `${b.getAttribute('aria-label')} at ${Math.round(x - r.x)}px`);
          }),
        );
        expect(wrong, `${id} at ${size}`).toEqual([]);
      }
    }
  });
});

test.describe('on a touch screen, narrow cards', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });
  freshBoardEachTest();

  test('the Focus button, set further from the next one there, never sticks out of the card', async ({ page }) => {
    const all: Record<string, object> = {
      a: list('a', { w: 200 }),
      b: note('b', { w: 210, x: 400 }),
      c: list('c', { w: 200, y: 400, collapsed: true }),
      d: note('d', { w: 240, x: 400, y: 400, estimate: 90 }),
    };
    await seed(page, { cards: all, order: Object.keys(all) });
    for (const size of [1, 1.3, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      for (const id of Object.keys(all)) await expectClear(page.locator(`[data-card-id="${id}"]`), `${id} at ${size}`);
    }
  });
});

test.describe('a collapsed container', () => {
  freshBoardEachTest();

  /** Where the middle of a block's drawn title is, from the block's own middle. */
  const offCenter = async (block: Locator, title: Locator) => {
    const b = await box(block);
    const t = await title.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = el.matches('.autosize') ? el.getBoundingClientRect() : range.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    return { x: t.x - (b.x + b.width / 2), y: t.y - (b.y + b.height / 2) };
  };
  const both = (title: string, w = 320) => ({
    cards: { a: list('a', { title, collapsed: true, w }) },
    columns: { c: container('c', title, [], { collapsed: true, y: 300, w }) },
    order: ['a', 'c'],
  });

  /** The container's title is at the collapsed checklist's place: in the middle of the block, across and down. */
  const expectSame = async (page: Page, when: string) => {
    const card = page.locator('[data-card-id="a"]');
    const col = columns(page).first();
    const [a, c] = [await offCenter(card, card.locator('.card-preview')), await offCenter(col, col.locator('.column-title'))];
    expect(Math.abs(c.x), `${when}, in the middle`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(c.y - a.y), `${when}, down`).toBeLessThanOrEqual(1.5);
    return Math.abs(c.x - a.x);
  };

  test('shows its title in the middle, where a collapsed checklist has it, and a short one stays there when selected', async ({ page }) => {
    await seed(page, both('Trip'));
    const col = columns(page).first();
    expect(await expectSame(page, 'left alone'), 'across').toBeLessThanOrEqual(1.5);
    await col.hover();
    await expectSame(page, 'pointed at');
    await col.locator('.column-header').click({ position: { x: 9, y: 20 } });
    await expect(col).toHaveClass(/selected/);
    await expectSame(page, 'selected');
    await col.getByLabel('Container title').click();
    await expectSame(page, 'typed in');
    // Opened again, it goes back to the left.
    await col.getByRole('button', { name: 'Expand container' }).click();
    expect((await box(col.locator('.column-title'))).x - (await box(col)).x).toBeLessThanOrEqual(13);
  });

  test('is in the middle at bigger text too; while its buttons show, the title slides left just enough to stay readable beside them', async ({ page }) => {
    await seed(page, both('Weekend', 280));
    const col = columns(page).first();
    const title = col.locator('.column-title');
    for (const size of [1, 1.3, 1.5]) {
      while ((await scale(page)) < size) await larger(page).click();
      await page.mouse.move(5, 400);
      await expectSame(page, `left alone at ${size}`);
      await col.hover({ position: { x: 9, y: 30 } });
      const shown = await box(title);
      const gap = (await box(col.getByRole('button', { name: 'Add a checklist' }))).x - (shown.x + shown.width);
      expect(gap, `pointed at, at ${size}`).toBeGreaterThanOrEqual(0);
      expect(gap, `pointed at, at ${size}`).toBeLessThanOrEqual(6);
      // A click then selects it without moving the title under the pointer.
      await col.locator('.column-header').click({ position: { x: 9, y: 30 } });
      await expect(col).toHaveClass(/selected/);
      expect(Math.abs((await box(title)).x - shown.x), `selected at ${size}`).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
      await expect(col).not.toHaveClass(/selected/);
    }
  });

  test.describe('on a phone', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    test('has its title in the middle too, until it is tapped and its buttons show', async ({ page }) => {
      await seed(page, both('Weekend', 280));
      const col = columns(page).first();
      await expectSame(page, 'left alone');
      await col.locator('.column-header').tap({ position: { x: 9, y: 30 } });
      await expect(col).toHaveClass(/selected/);
      const plus = await box(col.getByRole('button', { name: 'Add a checklist' }));
      const t = await box(col.locator('.column-title'));
      expect(t.x + t.width).toBeLessThanOrEqual(plus.x + 0.5);
    });
  });

  test('a very long title has the whole row while left alone, and keeps clear of the buttons once selected, at any text size', async ({ page }) => {
    await seed(page, both('Everything to sort out before the summer holidays', 280));
    const col = columns(page).first();
    const title = col.locator('.column-title');
    const c = await box(col);
    expect((await box(title)).width).toBeGreaterThan(c.width - 30);
    await col.locator('.column-header').click({ position: { x: 9, y: 30 } });
    await expect(col).toHaveClass(/selected/);
    for (let step = 0; step < 12; step++) {
      const plus = await box(col.getByRole('button', { name: 'Add a checklist' }));
      const t = await box(title);
      const at = await scale(page);
      expect(t.x, `at ${at}`).toBeGreaterThanOrEqual(c.x);
      expect(t.x + t.width, `at ${at}`).toBeLessThanOrEqual(plus.x + 0.5);
      if ((await larger(page).getAttribute('aria-disabled')) === 'true') break;
      await larger(page).click();
    }
  });
});
