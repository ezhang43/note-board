import { expect, test, type Locator, type Page } from '@playwright/test';
import { appearance, box, clickEmpty, columns, fontsLoaded, freshBoardEachTest, toggleDark } from './helpers';

// "Honey Block" (owner pick, option A of three, 2026-12-26): the website's look inside the app. A solid honey bar with
// dark brown pills (in dark mode a deep bar with honey pills: owner request 2026-12-27); big titles in the website's title font; flat, strong blocks of color with no outlines,
// resting on one soft shadow (owner pick 2027-01-01; they were flat). What must not change: which buttons there are, and where saved blocks sit and how tall they are.

freshBoardEachTest();

const HONEY = 'rgb(255, 207, 63)';
const INK = 'rgb(58, 38, 20)';
const PAPER = 'rgb(255, 251, 241)'; // cards, menus and the words on the dark pills
const CREAM = 'rgb(251, 240, 220)'; // dark mode's ink
const CLEAR = 'rgba(0, 0, 0, 0)';

const bar = (page: Page) => page.locator('header.toolbar');
const css = (l: Locator, prop: string, pseudo?: string) => l.evaluate((el, [p, ps]) => getComputedStyle(el, ps).getPropertyValue(p as string), [prop, pseudo] as const);

/** WCAG contrast of what an element draws (its words, a border or its keyboard ring) on what is really behind it. */
const contrast = (l: Locator, prop: 'color' | 'border-top-color' | 'outline-color' = 'color') =>
  l.evaluate((el, prop) => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
    const paint = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    };
    const luminance = () => {
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    // The keyboard ring is drawn outside its element, so what is behind it starts at the parent.
    const behind: Element[] = [];
    for (let e: Element | null = prop === 'outline-color' ? el.parentElement : el; e; e = e.parentElement) behind.unshift(e);
    paint('#fff');
    for (const e of behind) paint(getComputedStyle(e).backgroundColor);
    const under = luminance();
    paint(getComputedStyle(el).getPropertyValue(prop));
    const over = luminance();
    return (Math.max(over, under) + 0.05) / (Math.min(over, under) + 0.05);
  }, prop);

/** Whether an outline and a shadow are seen. (A see-through border is fine: Windows High Contrast draws it as a real line.) */
const edges = (l: Locator) =>
  l.evaluate((el) => {
    const cs = getComputedStyle(el);
    const clear = (color: string) => /, 0\)$/.test(color);
    return { outline: parseFloat(cs.borderTopWidth) > 0 && !clear(cs.borderTopColor), shadow: !(cs.boxShadow.match(/rgba?\([^)]*\)/g) ?? []).every(clear) };
  });

const list = (id: string, title: string, o = {}) => ({
  id, kind: 'todo', color: null, collapsed: false, h: null, x: 100, y: 100, w: 240, title, completedOpen: true, ...o,
  items: [{ id: `${id}1`, text: 'Socks', done: true, children: [] }, { id: `${id}2`, text: 'Charger', done: false, children: [] }],
});
const note = (id: string, text: string, o = {}) => ({ id, kind: 'note', color: null, collapsed: false, h: null, x: 100, y: 100, w: 240, text, ...o });
const container = (id: string, title: string, cardIds: string[], o = {}) => ({ id, title, x: 100, y: 100, w: 280, h: null, color: null, collapsed: false, cardIds, ...o });

/** Opens the page on this board, as if it had been saved here before. */
async function openBoard(page: Page, blocks: { cards?: Record<string, object>; columns?: Record<string, object>; order: string[] }, theme: 'light' | 'dark' = 'light') {
  await page.evaluate(
    ([blocks, theme]) => {
      localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board: { name: 'Summer trip', snap: true, cards: {}, columns: {}, ...(blocks as object) } }));
      localStorage.setItem('note-board:theme', theme as string);
    },
    [blocks, theme] as const,
  );
  await page.reload();
  await fontsLoaded(page);
  await page.mouse.move(0, 0);
}

async function openSignedIn(page: Page) {
  await page.goto('/?signed-in&demo-user=Honey');
  await fontsLoaded(page);
  await page.mouse.move(700, 600);
}

/** The color the installed app's window frame (its title bar) takes. */
const frame = (page: Page) =>
  page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content;
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });

test('the bar is solid honey in light and a deep, calm shade in dark, with no line under it', async ({ page }) => {
  for (const dark of [false, true]) {
    if (dark) await toggleDark(page);
    await expect(bar(page)).toHaveCSS('background-color', dark ? 'rgb(74, 56, 39)' : HONEY);
    await expect(bar(page)).toHaveCSS('border-bottom-width', '0px');
  }
});

test('the window’s own bar is the board’s color, not the toolbar’s, so there is a strip to drag the window by', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    for (const colors of ['honey', 'ocean']) {
      await page.evaluate(([t, c]) => { localStorage.setItem('note-board:theme', t); localStorage.setItem('note-board:color-theme', c); }, [theme, colors]);
      await page.reload();
      await fontsLoaded(page);
      const board = await css(page.locator('body'), 'background-color');
      await expect.poll(() => frame(page), `${theme} ${colors}`).toBe(board);
      expect(await css(bar(page), 'background-color')).not.toBe(board);
    }
  }
  // A computer's window made as narrow as a phone still has its strip.
  await page.setViewportSize({ width: 560, height: 800 });
  await page.reload();
  await fontsLoaded(page);
  await expect.poll(() => frame(page)).toBe(await css(page.locator('body'), 'background-color'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  // Switching while it is open changes it at once.
  await toggleDark(page);
  expect(await frame(page)).toBe(await css(page.locator('body'), 'background-color'));
});

test('the bar is 76px tall, and 64px in a low or a narrow window', async ({ page }) => {
  for (const [width, height, tall] of [[1440, 900, 76], [1440, 700, 64], [1024, 900, 64]] as const) {
    await page.setViewportSize({ width, height });
    expect((await box(bar(page))).height, `${width} x ${height}`).toBe(tall);
  }
});

test('each color theme has a bar of its own, light and dark, and everything on it can be read', async ({ page }) => {
  await openSignedIn(page);
  const seen = new Set<string>();
  for (const dark of [false, true]) {
    if (dark) await toggleDark(page);
    for (const name of ['Honey', 'Ocean', 'Forest', 'Lavender', 'Rose', 'Slate']) {
      const chip = (await appearance(page)).getByRole('button', { name, exact: true });
      await chip.click();
      const dot = await css(chip.locator('.theme-dot'), 'background-color');
      await page.keyboard.press('Escape');
      const color = await css(bar(page), 'background-color');
      seen.add(color);
      if (!dark) expect(color, name).toBe(dot);
      // (Undo and Redo are faded: there is nothing to undo.)
      for (const b of await bar(page).locator(':is(:scope > .tb-button, :scope > * > .tb-button):not([aria-disabled]), .board-name > input').all())
        expect(await contrast(b), `${name}, ${dark ? 'dark' : 'light'}: ${await b.getAttribute('aria-label') ?? await b.textContent()}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  expect(seen.size).toBe(12);
});

test('the Add buttons are one pill: dark brown with paper words and honey pictures, in dark mode honey with dark ones', async ({ page }) => {
  for (const dark of [false, true]) {
    if (dark) await toggleDark(page);
    const pill = bar(page).getByRole('group', { name: 'Add' });
    await expect(pill).toHaveCSS('background-color', dark ? HONEY : INK);
    expect(parseFloat(await css(pill, 'border-top-left-radius'))).toBeGreaterThanOrEqual((await box(pill)).height / 2);
    for (const name of ['Note', 'Checklist', 'New container', 'Brain dump']) {
      const b = pill.getByRole('button', { name, exact: true });
      await expect(b.locator('svg')).toHaveCSS('color', dark ? INK : HONEY);
      await expect(b).toHaveCSS('color', dark ? INK : PAPER);
      // The keyboard ring shows on the pill (it is drawn just outside the button, over the pill).
      await page.keyboard.press('Shift');
      await b.focus();
      expect(await contrast(b, 'outline-color'), `${name}'s ring`).toBeGreaterThanOrEqual(3);
    }
  }
});

test('Share is a white pill with its word (a quiet one in dark mode); short of room its picture stays, still named Share', async ({ page }) => {
  await openSignedIn(page);
  const share = bar(page).getByRole('button', { name: 'Share', exact: true });
  for (const dark of [false, true]) {
    if (dark) await toggleDark(page);
    if (!dark) await expect(share).toHaveCSS('background-color', PAPER);
    await expect(share).toHaveCSS('color', dark ? CREAM : INK);
    expect(await css(share, 'background-color')).not.toBe(await css(bar(page), 'background-color'));
    expect(await contrast(share)).toBeGreaterThanOrEqual(4.5);
  }
  await expect(share.getByText('Share')).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 800 });
  await expect(share.getByText('Share')).toBeVisible();
  await page.setViewportSize({ width: 1179, height: 800 });
  await expect(share.getByText('Share')).toBeHidden();
  await expect(share).toBeVisible();
});

test('titles are big and in the website’s title font; what is written under them is in the app’s rounder letters', async ({ page }) => {
  await openBoard(page, { cards: { a: list('a', 'Packing'), n: note('n', 'Gate closes early') }, columns: { c: container('c', 'Trip', ['a', 'n']) }, order: ['c'] });
  for (const [title, size] of [[page.getByLabel('Board name'), 27], [page.getByLabel('Container title'), 20], [page.getByLabel('List title'), 16]] as const) {
    expect(await css(title, 'font-family')).toMatch(/^"?Familjen Grotesk/);
    await expect(title).toHaveCSS('font-weight', '700');
    await expect(title).toHaveCSS('font-size', `${size}px`);
  }
  expect(await page.evaluate(() => document.fonts.check('700 20px "Familjen Grotesk"')), 'the title font has arrived').toBe(true);
  for (const words of [page.getByLabel('Item text').first(), page.getByLabel('Note text')]) expect(await css(words, 'font-family')).toMatch(/^"?Nunito/);
});

for (const theme of ['light', 'dark'] as const) {
  test(`cards and containers are flat blocks of color with no outline, on one soft shadow (${theme})`, async ({ page }) => {
    await openBoard(
      page,
      {
        cards: { a: list('a', 'Packing'), b: list('b', 'Buy'), l: list('l', 'Loose', { x: 800 }), t: list('t', 'Tinted', { x: 1100, titleColor: 'sky' }) },
        columns: { c: container('c', 'Trip', ['a']), s: container('s', 'Sky', ['b'], { x: 440, color: 'sky' }) },
        order: ['c', 's', 'l', 't'],
      },
      theme,
    );
    const [plain, sky, card] = theme === 'light' ? ['rgb(233, 214, 169)', 'rgb(194, 217, 255)', PAPER] : ['rgb(74, 56, 39)', 'rgb(28, 85, 153)', 'rgb(50, 38, 26)'];
    for (const [id, color] of [['c', plain], ['s', sky]] as const) {
      const c = page.locator(`[data-col-id="${id}"]`);
      expect(await edges(c), id).toEqual({ outline: false, shadow: true });
      await expect(c).toHaveCSS('background-color', color);
      await expect(c).toHaveCSS('border-top-left-radius', '24px');
      expect(await contrast(c.getByLabel('Container title')), `${id}: title`).toBeGreaterThanOrEqual(4.5);
    }
    for (const id of ['a', 'l', 't']) {
      const c = page.locator(`[data-card-id="${id}"]`);
      expect(await edges(c), id).toEqual({ outline: false, shadow: true });
      await expect(c).toHaveCSS('background-color', card);
      await expect(c).toHaveCSS('border-top-left-radius', '14px');
    }
    // A colored title row is the full color, edge to edge.
    const row = page.locator('[data-card-id="t"] .card-header');
    await expect(row).toHaveCSS('background-color', sky);
    expect((await box(row)).x).toBe((await box(page.locator('[data-card-id="t"]'))).x);
    expect((await box(row)).width).toBe((await box(page.locator('[data-card-id="t"]'))).width);
  });

  test(`blocks are as tall as they always were, so a saved board stays put (${theme})`, async ({ page }) => {
    await openBoard(
      page,
      {
        cards: { a: list('a', 'Packing'), b: list('b', 'Buy', { titleColor: 'mint' }), z: list('z', 'Later') },
        columns: { c: container('c', 'Trip', ['a', 'b']), s: container('s', 'Someday', ['z'], { x: 440, collapsed: true }), e: container('e', 'Empty', [], { x: 780 }) },
        order: ['c', 's', 'e'],
      },
      theme,
    );
    const height = async (sel: string) => (await box(page.locator(sel))).height;
    const a = await height('[data-card-id="a"]');
    const b = await height('[data-card-id="b"]');
    expect(b - a, 'a colored title row').toBe(0);
    expect(await height('[data-col-id="c"]')).toBe(42 + a + 10 + b + 10);
    expect(await height('[data-col-id="s"]')).toBe(60);
    expect(await height('[data-col-id="e"]')).toBe(220);
    for (const id of ['c', 's']) {
      const t = await box(page.locator(`[data-col-id="${id}"]`).getByLabel('Container title'));
      expect(t.y + t.height / 2 - (await box(page.locator(`[data-col-id="${id}"]`))).y, `${id}: the title's middle`).toBe(id === 's' ? 30 : 21);
    }
    // The box in an empty container fills it, with the same room around it as a card has.
    const [empty, drop] = [await box(page.locator('[data-col-id="e"]')), await box(page.locator('[data-col-id="e"] .column-empty'))];
    expect(drop.y - empty.y).toBe(42);
    for (const room of [drop.x - empty.x, empty.x + empty.width - drop.x - drop.width, empty.y + empty.height - drop.y - drop.height]) expect(room).toBe(10);
  });

  test(`a container's title row is as tall as a checklist's, at every usual text size (${theme})`, async ({ page }) => {
    for (const size of ['small', 'normal', 'larger', 'huge']) {
      await page.evaluate((s) => localStorage.setItem('note-board:font', s), size);
      await openBoard(
        page,
        {
          cards: {
            a: list('a', 'Packing'), p: list('p', 'Plain', { x: 440, w: 300 }), t: list('t', 'Mint', { x: 780, w: 300, titleColor: 'mint' }),
            k: { id: 'k', kind: 'link', color: null, collapsed: false, h: null, x: 1120, y: 100, w: 300, title: 'Link', url: 'https://example.com', titleColor: 'sky' },
          },
          columns: { c: container('c', 'Trip', ['a']) },
          order: ['c', 'p', 't', 'k'],
        },
        theme,
      );
      const top = async (sel: string) => (await box(page.locator(sel))).y;
      const row = (await top('[data-card-id="a"]')) - (await top('[data-col-id="c"]'));
      // The colored row ends where the color does; a plain one where its items start.
      for (const id of ['t', 'k']) {
        const colored = await box(page.locator(`[data-card-id="${id}"] .card-header`));
        expect(colored.y + colored.height - (await top(`[data-card-id="${id}"]`)), `${size}: colored ${id}`).toBeCloseTo(row, 1);
      }
      expect((await top('[data-card-id="p"] .todo-body')) - (await top('[data-card-id="p"]')), `${size}: plain`).toBeCloseTo(row, 1);
      expect(row, size).toBeGreaterThanOrEqual(42);
    }
  });

  test(`a tick is honey with a dark tick mark; an empty box is a clear outline (${theme})`, async ({ page }) => {
    await openBoard(page, { cards: { a: list('a', 'Packing') }, order: ['a'] }, theme);
    const [ticked, empty] = [page.getByRole('checkbox').nth(0), page.getByRole('checkbox').nth(1)];
    await expect(ticked).toHaveCSS('background-color', HONEY);
    expect(await css(ticked, 'background-image')).toContain('%233a2614');
    await expect(empty).toHaveCSS('background-color', CLEAR);
    expect(await contrast(empty, 'border-top-color')).toBeGreaterThanOrEqual(3);
  });

  test(`what deletes has words that can be read (${theme})`, async ({ page }) => {
    await openBoard(page, { cards: { a: list('a', 'Packing') }, columns: { c: container('c', 'Trip', ['a'], { color: 'rose' }) }, order: ['c'] }, theme);
    await columns(page).first().hover();
    await page.getByRole('button', { name: 'Delete container and its cards' }).click();
    for (const name of ['Delete container', 'Keep container']) expect(await contrast(page.getByRole('alertdialog').getByRole('button', { name, exact: true })), name).toBeGreaterThanOrEqual(4.5);
  });
}

test('a long container title is whole while the container is left alone; its buttons lie over the title’s end only', async ({ page }) => {
  await openBoard(page, { cards: { a: list('a', 'Packing') }, columns: { c: container('c', 'Things to sort out', ['a'], { color: 'sky' }) }, order: ['c'] });
  const col = columns(page).first();
  const title = col.getByLabel('Container title');
  const cut = () => title.evaluate((el: HTMLInputElement) => el.scrollWidth > el.clientWidth);
  expect(await cut()).toBe(false);
  const rest = await box(title);
  const plus = col.getByRole('button', { name: 'Add a checklist' });
  await expect(plus).toHaveCSS('opacity', '0');
  // Pointed at: the buttons show, on the container's own color, and nothing moves.
  await col.hover();
  await expect(plus).toHaveCSS('opacity', '1');
  expect(await box(title)).toEqual(rest);
  expect(await css(col.locator('.column-actions'), 'background-image')).toContain(await css(col, 'background-color'));
  // Typing in it, or with the container selected, the title keeps clear of them.
  await title.click({ position: { x: 20, y: 10 } });
  const clear = async () => (await box(title)).x + (await box(title)).width <= (await box(plus)).x;
  expect(await clear(), 'while typing').toBe(true);
  await page.keyboard.press('Escape');
  await col.locator('.column-header').click({ position: { x: 8, y: 20 } });
  await expect(col).toHaveClass(/selected/);
  expect(await clear(), 'while selected').toBe(true);
});

test('a container keeps its size while a card is held over it', async ({ page }) => {
  await openBoard(page, { cards: { a: list('a', 'Packing'), l: list('l', 'Loose', { x: 600 }) }, columns: { c: container('c', 'Trip', ['a']) }, order: ['c', 'l'] });
  const col = columns(page).first();
  const before = await box(col);
  const card = await box(page.locator('[data-card-id="l"]'));
  await page.mouse.move(card.x + 8, card.y + 18);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2, before.y + before.height - 20, { steps: 10 });
  await expect(col).toHaveClass(/drop-target/);
  expect(await box(col)).toEqual(before);
  await page.mouse.up();
});

test('bottom right: round pills of one height; the tools are dark brown with honey pictures, the other way round in dark mode', async ({ page }) => {
  const corner = page.locator('.corner-controls');
  const tools = corner.locator('.dock-tools');
  for (const pill of [tools, corner.getByRole('group', { name: 'Text size' }), corner.getByRole('group', { name: 'Zoom' })]) {
    expect((await box(pill)).height).toBe(46);
    expect(parseFloat(await css(pill, 'border-top-left-radius'))).toBeGreaterThanOrEqual(23);
  }
  for (const dark of [false, true]) {
    if (dark) await toggleDark(page);
    const [block, words, pictures] = dark ? [HONEY, INK, INK] : [INK, PAPER, HONEY];
    const journal = tools.getByRole('button', { name: 'Journal' });
    await expect(tools).toHaveCSS('background-color', block);
    await expect(journal).toHaveCSS('color', words);
    await expect(journal.locator('svg')).toHaveCSS('color', pictures);
    // Its panel open, the button is turned inside out.
    await journal.click();
    await expect(journal).toHaveCSS('background-color', dark ? INK : HONEY);
    await expect(journal).toHaveCSS('color', dark ? HONEY : INK);
    await journal.click();
    await expect(journal).toHaveAttribute('aria-pressed', 'false');
  }
});

test('the keyboard ring can be seen on the bar, on its dark pill and on the dark tools, light and dark', async ({ page }) => {
  await openSignedIn(page);
  for (const dark of [false, true]) {
    if (dark) await toggleDark(page);
    await page.keyboard.press('Tab');
    for (const b of [
      bar(page).getByRole('button', { name: 'Arrange', exact: true }),
      bar(page).getByRole('button', { name: 'Share', exact: true }),
      bar(page).getByRole('button', { name: 'Note', exact: true }),
      page.locator('.dock-tools').getByRole('button', { name: 'Journal' }),
    ]) {
      await b.focus();
      const name = `${(await b.textContent()) || ''} ${dark ? 'dark' : 'light'}`;
      expect(await css(b, 'outline-style'), name).toBe('solid');
      expect(await contrast(b, 'outline-color'), name).toBeGreaterThanOrEqual(3);
    }
  }
});

test('highlighted words are marked in honey, and can still be read', async ({ page }) => {
  await openBoard(page, { cards: { n: note('n', 'Gate closes early') }, order: ['n'] });
  const mark = await css(page.getByLabel('Note text'), 'background-color', '::selection');
  const [r, g, b] = mark.match(/[\d.]+/g)!.map(Number);
  expect(r, mark).toBeGreaterThan(b * 1.5); // yellow, not gray
  expect(g, mark).toBeGreaterThan(b * 1.5);
});

test('a time estimate is a dark brown tag with honey words (honey with dark words in dark mode)', async ({ page }) => {
  await openBoard(page, { cards: { n: note('n', 'Ask Sam', { estimate: 15 }) }, order: ['n'] });
  const tag = page.locator('.estimate-chip:not(.add)');
  await expect(tag).toHaveCSS('background-color', INK);
  await expect(tag).toHaveCSS('color', HONEY);
  await toggleDark(page);
  await expect(tag).toHaveCSS('background-color', HONEY);
  await expect(tag).toHaveCSS('color', INK);
});

test('pointing at a tool on the bar only shades it: no box, and its picture stays readable, in dark mode and a narrow window too', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('note-board:theme', 'dark'));
  for (const width of [1440, 560]) {
    await page.setViewportSize({ width, height: 800 });
    await page.reload();
    await fontsLoaded(page);
    const boards = bar(page).locator('.boards-menu-wrap > .tb-button');
    await boards.hover();
    await expect(boards).toHaveCSS('color', CREAM);
    expect(await contrast(boards)).toBeGreaterThanOrEqual(4.5);
    await expect(boards).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    expect(await boards.evaluate((el) => getComputedStyle(el).backgroundColor), `${width}px`).toContain('/ 0.1');
  }
});

test('the template tiles stand out from their dialog', async ({ page }) => {
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await page.getByRole('menuitem', { name: /template/ }).click();
  const tile = page.locator('.templates-panel .tpl-tile').first();
  await expect(tile).toBeVisible();
  expect(await css(tile, 'background-color')).not.toBe(await css(page.locator('.templates-panel'), 'background-color'));
});

test.describe('on a tablet', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 900 } });

  test('a press anywhere on a header button does that button, never the one of the card under it', async ({ page }) => {
    await openBoard(page, {
      cards: { a: list('a', 'Packing'), b: note('b', 'Ideas'), n: note('n', 'Ideas'), l: list('l', 'Later') },
      columns: { c: container('c', 'Trip', ['a', 'b']), d: container('d', 'Notes', ['n', 'l'], { x: 500 }) },
      order: ['c', 'd'],
    });
    const wrong = await page.evaluate(() => {
      const bad: string[] = [];
      for (const b of document.querySelectorAll('.column-actions > button, .card-header > .icon-button')) {
        const r = b.getBoundingClientRect();
        for (let y = r.top + 0.5; y < r.bottom; y += 0.5) {
          const hit = document.elementFromPoint(r.left + r.width / 2, y)?.closest('button');
          if (hit !== b) bad.push(`${b.getAttribute('aria-label')} at ${(y - r.top).toFixed(1)}: ${hit?.getAttribute('aria-label') ?? 'nothing'}`);
        }
      }
      return bad;
    });
    expect(wrong).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('the top bar is honey and the bar along the bottom is dark brown, with paper pictures and a honey +', async ({ page }) => {
    await expect(bar(page)).toHaveCSS('background-color', HONEY);
    await expect(page.getByLabel('Board name')).toHaveCSS('color', INK);
    const bottom = page.locator('.phone-bar');
    await expect(bottom).toHaveCSS('background-color', INK);
    await expect(bottom.getByRole('button', { name: 'More', exact: true })).toHaveCSS('color', PAPER);
    const plus = bottom.getByRole('button', { name: 'Add', exact: true });
    await expect(plus).toHaveCSS('background-color', HONEY);
    await expect(plus).toHaveCSS('color', INK);
    // There is no window to drag on a phone: its status bar runs on from the top bar.
    for (const dark of [false, true]) {
      if (dark) await page.evaluate(() => localStorage.setItem('note-board:theme', 'dark')).then(() => page.reload());
      await fontsLoaded(page);
      expect(await css(bar(page), 'background-color')).toBe(dark ? 'rgb(74, 56, 39)' : HONEY);
      await expect.poll(() => frame(page)).toBe(await css(bar(page), 'background-color'));
      expect(await contrast(page.getByLabel('Board name'))).toBeGreaterThanOrEqual(7);
    }
  });

  test('a card open for typing brings up a dark bar too, and its Done reads', async ({ page }) => {
    await openBoard(page, { cards: { a: list('a', 'Packing', { x: 16, y: 90 }) }, order: ['a'] });
    await page.getByLabel('Item text').first().tap();
    const keys = page.locator('.item-bar');
    await expect(keys).toHaveCSS('background-color', INK);
    for (const name of ['Done typing', 'Delete item']) expect(await contrast(keys.getByRole('button', { name })), name).toBeGreaterThanOrEqual(4.5);
    await clickEmpty(page);
  });

  test('the status bar runs on from the top bar, and follows when the phone is turned', async ({ page }) => {
    await openBoard(page, { cards: {}, columns: {}, order: [] });
    await expect.poll(() => frame(page)).toBe(await css(bar(page), 'background-color'));
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => frame(page)).toBe(await css(page.locator('body'), 'background-color'));
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => frame(page)).toBe(await css(bar(page), 'background-color'));
  });
});
