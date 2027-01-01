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
        // Hidden only above 200%, or on a card too narrow to hold it beside a time estimate or a list's count.
        if (at <= 2 && !['narrowNote', 'timedNote', 'inTimedNote'].includes(id) && !(id === 'narrowList' && at > 1.5)) expect(names, `${id} at ${at}`).toContain('Focus card');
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

  // Owner, 2027-01-01: "in the after, the focus button is covering up the second number of the number of items in the checklist".
  const titles = { tiny: 'Hi', short: 'Trip', fills: 'Shopping', long: 'Weekly shopping list for the whole family' };
  const meets = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;

  for (const [name, title] of Object.entries(titles))
  test(`a list’s whole count can be read while the button shows, and the list never changes height (a title that is ${name})`, async ({ page }) => {
    const items = Array.from({ length: name === 'tiny' ? 2 : 12 }, (_, i) => ({ id: `i${i}`, text: 'Milk', done: false, children: [] }));
    const all: Record<string, object> = {};
    [200, 240, 320].forEach((w, j) => (all[`w${w}`] = list(`w${w}`, { title, w, x: [60, 320, 620][j], items: items.map((it) => ({ ...it, id: `${w}${it.id}` })) })));
    await seed(page, { cards: all, order: Object.keys(all) });
    for (const size of [1, 1.3, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      for (const id of Object.keys(all)) {
        const card = page.locator(`[data-card-id="${id}"]`);
        const what = `${id} at ${size}`;
        await page.mouse.move(5, 600);
        const tall = (await box(card)).height;
        const count = card.locator('.title-count');
        const title = card.locator('.card-title');
        const focus = card.getByRole('button', { name: 'Focus card' });
        const arrow = card.getByRole('button', { name: 'Collapse card' });
        const shows = async () => (await focus.count()) === 1 && (await focus.evaluate((el) => getComputedStyle(el).opacity)) === '1';
        // Pointing at an item: if the button shows, it is clear of the title and the count, and both are where they were.
        const rest = [await box(title), await box(count)];
        // The title's own letters: its box has empty room above and below them.
        const letters = { ...rest[0], y: rest[0].y + 6, height: rest[0].height - 12 };
        await card.locator('[data-item-id]').nth(1).hover();
        await page.waitForTimeout(150);
        if (await shows()) for (const b of [letters, rest[1]]) expect(meets(await box(focus), b), `${what}, on an item`).toBe(false);
        expect([await box(title), await box(count)], `${what}, on an item`).toEqual(rest);
        // Pointing at the title row: the whole count is on top, clear of the button, and the button can be pressed.
        await card.locator('.card-header').hover({ position: { x: 20, y: 14 } });
        await page.waitForTimeout(150);
        const top = await count.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return [r.x + 1, r.x + r.width / 2, r.right - 1].map((x) => document.elementFromPoint(x, r.y + r.height / 2) === el);
        });
        expect(top, `${what}, the count`).toEqual([true, true, true]);
        // It has moved only as far as the button needs, and not at all where there is room.
        const moved = rest[1].x - (await box(count)).x;
        const room = await arrow.evaluate((el, r) => el.getBoundingClientRect().x - r, rest[1].x + rest[1].width);
        expect(moved, `${what}, moved`).toBeLessThanOrEqual((await shows()) ? Math.max(0, 34 - room) + 0.5 : 0);
        // Too narrow for both, the count wins and the button goes.
        if (id === 'w320' || size <= (name === 'tiny' ? 1.3 : 1.5)) expect(await shows(), `${what}, the button shows`).toBe(true);
        if (await shows()) {
          expect(meets(await box(focus), await box(count)), `${what}, count and button`).toBe(false);
          expect(await focus.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el; }), `${what}, the button can be pressed`).toBe(true);
          // A long title has its count on the next line, and the button goes there with it: nothing lies over the title.
          if (rest[1].y > rest[0].y + rest[0].height - 2) expect(meets(await box(focus), letters), `${what}, the title`).toBe(false);
        }
        expect(await arrow.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + 1, r.y + r.height / 2) === el; }), `${what}, the arrow can be pressed`).toBe(true);
        expect((await box(card)).height, `${what}, height`).toBe(tall);
      }
    }
  });

  test('a collapsed card in a container cuts its preview short with “…” for the button, instead of lying under it', async ({ page }) => {
    await seed(page, { cards: { a: list('a', { w: null, collapsed: true, title: titles.long }), n: note('n', { w: null, h: null, collapsed: true }) }, columns: { c: container('c', 'Weekend', ['a', 'n']) }, order: ['c'] });
    for (const size of [1, 1.5, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      for (const id of ['a', 'n']) {
        const card = page.locator(`[data-card-id="${id}"]`);
        await card.hover();
        expect(meets(await box(card.getByRole('button', { name: 'Focus card' })), await box(card.locator('.card-preview'))), `${id} at ${size}`).toBe(false);
      }
    }
  });

  test('a collapsed card in a container too narrow for the button keeps its whole preview', async ({ page }) => {
    await seed(page, { cards: { n: note('n', { w: null, h: null, collapsed: true, estimate: 90 }) }, columns: { c: container('c', 'Weekend', ['n'], { w: 240 }) }, order: ['c'] });
    for (const size of [1, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      const card = page.locator('.card[data-card-id="n"]');
      await page.mouse.move(5, 600);
      const before = (await box(card.locator('.card-preview'))).width;
      await card.hover();
      const shown = await card.getByRole('button', { name: 'Focus card' }).count();
      const after = (await box(card.locator('.card-preview'))).width;
      if (!shown) expect(after, `at ${size}`).toBe(before);
      if (size === 2) expect(shown).toBe(0);
    }
  });

  test('reached by the keyboard beside a count on its own line, its focus ring is not cut off', async ({ page }) => {
    await seed(page, { cards: { a: list('a', { title: titles.long }) }, order: ['a'] });
    const card = page.locator('[data-card-id="a"]');
    const focus = card.getByRole('button', { name: 'Focus card' });
    await card.getByRole('button', { name: 'Delete card' }).focus();
    await page.keyboard.press('Tab');
    await expect(focus).toBeFocused();
    await expect(focus).toHaveCSS('opacity', '1');
    const cell = await box(card.locator('.title-cell'));
    const f = await box(focus);
    expect(cell.y + cell.height - (f.y + f.height)).toBeGreaterThanOrEqual(4); // a 2px ring, 2px out
    expect(cell.x + cell.width - (f.x + f.width)).toBeGreaterThanOrEqual(4);
  });

  test('from 225% text up there is no Focus button, so pointing at a card or selecting it moves nothing for one', async ({ page }) => {
    const all = { a: list('a', { w: 200, title: 'Weekly shopping' }), b: list('b', { title: 'Trip', x: 400 }), n: note('n', { w: null, h: null, collapsed: true }) };
    await seed(page, { cards: all, columns: { c: container('c', 'Weekend', ['n'], { x: 760 }) }, order: ['a', 'b', 'c'] });
    for (const size of [2.25, 3]) {
      while ((await scale(page)) < size) await larger(page).click();
      for (const id of Object.keys(all)) {
        const card = page.locator(`.card[data-card-id="${id}"]`);
        const places = async () => [await box(card), await box(card.locator('.card-title, .card-preview')), ...(id === 'n' ? [] : [await box(card.locator('.title-count')), await box(card.getByRole('button', { name: 'Collapse card' }))])];
        await page.mouse.move(5, 700);
        const before = await places();
        await card.locator('.card-header').hover({ position: { x: 20, y: 6 } });
        expect(await places(), `${id} at ${size}, pointed at`).toEqual(before);
        await page.mouse.down();
        await page.mouse.up();
        await expect(card).toHaveClass(/selected/);
        expect(await places(), `${id} at ${size}, selected`).toEqual(before);
        await page.keyboard.press('Escape');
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

  test('while the title is typed in it never lies over the letters: it goes where their line is full, and stays where there is room', async ({ page }) => {
    await seed(page, { cards: { a: list('a', { w: 260, title: 'Weekend shopping' }), b: list('b', { w: 260, title: 'Trip', x: 400 }) }, order: ['a', 'b'] });
    for (const [id, stays] of [['a', false], ['b', true]] as const) {
      const card = page.locator(`[data-card-id="${id}"]`);
      const focus = card.getByRole('button', { name: 'Focus card' });
      const title = card.getByLabel('List title');
      await card.locator('.card-header').hover({ position: { x: 4, y: 20 } });
      await expect(focus).toHaveCSS('opacity', '1');
      await title.focus();
      if (stays) expect(meets(await box(focus), await box(title))).toBe(false);
      await expect(focus).toBeVisible({ visible: stays });
      expect(meets(await box(card.locator('.title-count')), await box(title))).toBe(false);
      await page.keyboard.press('Escape');
      await card.locator('.card-header').hover({ position: { x: 4, y: 20 } });
      await expect(focus).toBeVisible();
    }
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

  test('the button is drawn whole beside a count that moved for it, with nothing of the title showing between', async ({ page }) => {
    await seed(page, { cards: { a: list('a', { w: 260, title: 'Trip' }), b: list('b', { w: 260, title: 'Weekend shopping', x: 400 }) }, order: ['a', 'b'] });
    const pictures: string[] = [];
    for (const id of ['a', 'b']) {
      const card = page.locator(`.card[data-card-id="${id}"]`);
      await card.evaluate((el) => el.classList.add('selected')); // what a tap does
      const f = await box(card.getByRole('button', { name: 'Focus card' }));
      pictures.push((await page.screenshot({ clip: { x: f.x - 2, y: f.y, width: f.width + 2, height: f.height } })).toString('base64'));
    }
    // The biggest difference of any pixel, 0 to 255: on paper-colored cards the cover's soft edge rounds one step off (owner's cozier look, 2027-01-01), which no eye sees.
    const off = await page.evaluate(async (pictures) => {
      const [a, b] = await Promise.all(pictures.map(async (png) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
        g.drawImage(img, 0, 0);
        return [img.width, img.height, ...g.getImageData(0, 0, img.width, img.height).data];
      }));
      return a.length === b.length ? Math.max(...a.map((v, i) => Math.abs(v - b[i]))) : 255;
    }, pictures);
    expect(off, 'the same picture as on a list with room to spare').toBeLessThanOrEqual(2);
  });

  test('a list’s whole count can be read there too, on a selected list of any width', async ({ page }) => {
    const all: Record<string, object> = {};
    [200, 220, 240, 280].forEach((w, j) => [2, 12].forEach((n, k) => {
      const id = `w${w}n${n}`;
      all[id] = list(id, { w, title: j % 2 ? 'Weekend shopping' : 'Trip', x: 20 + j * 300, y: 80 + k * 300, items: Array.from({ length: n }, (_, i) => ({ id: `${id}i${i}`, text: 'Milk', done: false, children: [] })) });
    }));
    await seed(page, { cards: all, order: Object.keys(all) });
    for (const size of [1, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      const wrong = await page.evaluate(() => [...document.querySelectorAll('.card')].flatMap((card) => {
        card.classList.add('selected'); // what a tap does; here to all at once
        const [c, f, cell] = ['.title-count', '.focus-chip', '.title-cell'].map((s) => card.querySelector(s)!.getBoundingClientRect());
        const meet = f.width > 0 && Math.min(c.right, f.right) - Math.max(c.x, f.x) > 0.5 && Math.min(c.bottom, f.bottom) - Math.max(c.y, f.y) > 0.5;
        const cut = c.x < cell.x - 0.5 || c.right > cell.right + 0.5;
        card.classList.remove('selected');
        return meet || cut ? [`${card.getAttribute('data-card-id')}: ${meet ? 'under the button' : 'cut off'}`] : [];
      }));
      expect(wrong, `at ${size}`).toEqual([]);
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

test.describe('the clock on a checklist item', () => {
  freshBoardEachTest();

  // Owner, 2027-01-01: "the clock is a bit small and looks out of place compared to the trashcan and dots icon as well in the checklist".
  test('is as big as the trash can beside it, on the same middle line, at every text size; the item’s text keeps its width', async ({ page }) => {
    await seed(page, { cards: { a: list('a', { w: 320 }) }, order: ['a'] });
    const row = page.locator('[data-item-id="a-1"]');
    const icon = (l: Locator) => l.evaluate((el) => ({ w: parseFloat(getComputedStyle(el, '::after').width), h: parseFloat(getComputedStyle(el, '::after').height) }));
    for (const size of [1, 1.15, 1.3, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      await row.hover();
      const [clock, trash, grip] = [row.locator('.estimate-chip.add'), row.locator('.item-trash'), row.locator('.item-grip')];
      expect(await icon(clock), `at ${size}`).toEqual(await icon(trash));
      const [c, t, g] = [await box(clock), await box(trash), await box(grip)];
      expect(Math.abs(c.y + c.height / 2 - (t.y + t.height / 2)), `at ${size}`).toBeLessThanOrEqual(0.5);
      // Its icon stays on the button, clear of the dots, and inside the card.
      expect(c.width, `at ${size}`).toBeGreaterThanOrEqual((await icon(clock)).w);
      expect(c.x, `at ${size}`).toBeGreaterThanOrEqual(g.x + g.width - 0.5);
      const card = await box(page.locator('[data-card-id="a"]'));
      expect(c.x + c.width, `at ${size}`).toBeLessThanOrEqual(card.x + card.width);
      // The strip is no wider than it was (46px times the step, and 26px), so no item wraps differently.
      const text = await box(row.locator('textarea'));
      expect(Math.abs(card.x + card.width - 12 - (text.x + text.width) - (46 * Math.min(size, 1.9) + 26)), `at ${size}`).toBeLessThanOrEqual(1.5);
    }
  });
});

/** The empty room, in px, between the drawn icons at a row's right end: [trash can to dots, dots to clock]. Measured on a picture, since each icon has its own empty margin. */
async function iconGaps(page: Page, row: Locator) {
  const [t, c] = [await box(row.locator('.item-trash')), await box(row.locator('.estimate-chip.add'))];
  const clip = { x: Math.floor(t.x), y: Math.floor(t.y), width: Math.ceil(c.x + c.width) - Math.floor(t.x), height: Math.floor(Math.min(t.height, c.height)) };
  const png = (await page.screenshot({ clip, scale: 'css' })).toString('base64');
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = `data:image/png;base64,${src}`;
    await img.decode();
    const ctx = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    const inked = (x: number) => Array.from({ length: img.height }, (_, y) => (y * img.width + x) * 4).some((i) => Math.abs(data[i] - data[0]) > 40);
    const gaps: number[] = [];
    let last = -1;
    for (let x = 0; x < img.width; x++) if (inked(x)) { if (last >= 0 && x - last > 8) gaps.push(x - last - 1); last = x; }
    return gaps;
  }, png);
}

// Owner, 2027-01-01: "is the trash can next to an individual item too far away from the 6 dots icon?" (at 175% it was 23px, and 14px from the dots to the clock).
test.describe('an item’s trash can, dots and clock', () => {
  const evenAtEverySize = async (page: Page, show: (row: Locator) => Promise<void>, widths: { trash: number; grip: number }) => {
    await seed(page, { cards: { a: list('a', { w: 320 }) }, order: ['a'] });
    const row = page.locator('[data-item-id="a-1"]');
    for (const size of [1, 1.15, 1.3, 1.5, 1.75, 2]) {
      while ((await scale(page)) < size) await larger(page).click();
      await show(row);
      await expect(row.locator('.item-trash')).toHaveCSS('opacity', '1');
      await page.waitForTimeout(150); // the fade
      const gaps = await iconGaps(page, row);
      expect(gaps, `at ${size}`).toHaveLength(2);
      expect(Math.abs(gaps[0] - gaps[1]), `at ${size}: ${gaps}`).toBeLessThanOrEqual(2);
      // The click areas are as they were, side by side, so a press meant for the dots is no nearer to deleting.
      const k = Math.min(size, 1.9);
      const [t, g] = [await box(row.locator('.item-trash')), await box(row.locator('.item-grip'))];
      expect(Math.abs(t.width - widths.trash * k), `at ${size}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(g.width - widths.grip * k), `at ${size}`).toBeLessThanOrEqual(0.5);
      expect(g.x - (t.x + t.width), `at ${size}`).toBeGreaterThanOrEqual(-0.5);
      const hit = (x: number) => page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.className ?? '', [x, t.y + t.height / 2]);
      expect(await hit(t.x + 3), `at ${size}`).toContain('item-trash');
    }
  };

  test.describe('with a mouse', () => {
    freshBoardEachTest();
    test('are evenly apart at every text size, with their click areas as they were', async ({ page }) => {
      await evenAtEverySize(page, (row) => row.hover(), { trash: 28, grip: 18 });
    });
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });
    freshBoardEachTest();
    test('are evenly apart there too', async ({ page }) => {
      await evenAtEverySize(page, (row) => row.locator('textarea').focus(), { trash: 24, grip: 14 });
    });
  });
});
