import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded, freshBoardEachTest, openVisualizer as pressVisualizer } from './helpers';

// Visualizer (owner request 2026-11-12): a full-screen, looping, read-only view of what Clean up moved
// into the Completed panels. Since 2027-01-01 it is a honeycomb: each category (or board) has its own part of
// the comb, each item a drop of honey, and up to 8 items show on cards at a time.

freshBoardEachTest();

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Visualizer' });
const rangeButton = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const count = (page: Page, label: string) => dialog(page).locator('.viz-count').filter({ hasText: label }).locator('.viz-count-number');

/** [board, list, text, days ago]: three boards' worth of cleaned-up items, one older than 30 days and one older than 7. */
const SEED: [string, string, string, number, string[]?][] = [
  ['home', 'Groceries', 'milk', 0],
  ['home', 'Groceries', 'bread', 0],
  ['home', 'Groceries', 'eggs', 1],
  ['home', 'Chores', 'laundry', 10],
  ['b2', 'Tools', 'sand', 2],
  ['b2', 'Tools', 'paint', 40],
];

/** Saves two boards (Home and Garage) with the items above already cleaned up, then reloads. Returns how many of them fall in this calendar week. */
async function seed(page: Page, rows: [string, string, string, number, string[]?][] = SEED) {
  const inWeek = await page.evaluate((seed) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const key = (ago: number) => {
      const d = new Date();
      d.setDate(d.getDate() - ago);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const boards: Record<string, unknown> = {};
    for (const [id, name] of [['home', 'Home'], ['b2', 'Garage']]) {
      const groups: Record<string, { date: string; entries: unknown[] }> = {};
      seed.filter((s) => s[0] === id).forEach(([, list, text, ago, subs], i) => {
        const date = key(ago);
        groups[date] ??= { date, entries: [] };
        groups[date].entries.push({ item: { id: `${id}_${i}`, text, done: true, children: (subs ?? []).map((t, k) => ({ id: `${id}_${i}_${k}`, text: t, done: true, children: [] })) }, fromCardId: `${id}_l`, fromTitle: list, fromParentId: null });
      });
      const sorted = Object.values(groups).sort((a, b) => (a.date < b.date ? 1 : -1));
      boards[id] = { name, snap: true, cards: { [`${id}_done`]: { id: `${id}_done`, kind: 'completed', color: 'stone', x: 0, y: 0, groups: sorted } }, columns: {}, order: [`${id}_done`] };
    }
    localStorage.setItem('note-board:v1', JSON.stringify({ version: 6, home: 'home', boards }));
    const sinceMonday = (new Date().getDay() + 6) % 7;
    return seed.filter((s) => s[3] <= sinceMonday).length;
  }, rows);
  await page.reload();
  await fontsLoaded(page);
  return inWeek;
}

async function openVisualizer(page: Page) {
  await pressVisualizer(page);
  await expect(dialog(page)).toBeVisible();
}

test('opens from the ⋯ More menu, shuts the menu, and closes with Escape or the × button', async ({ page }) => {
  await openVisualizer(page);
  await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);

  await openVisualizer(page);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(dialog(page)).toHaveCount(0);
  // The board is as it was: no card, nothing selected.
  await expect(page.locator('[data-card-id]')).toHaveCount(0);
});

test('counts every board: done today, this week and in the range; the switch opens on 30 days and changes the range', async ({ page }) => {
  const inWeek = await seed(page);
  await openVisualizer(page);
  await expect(rangeButton(page, '30 days')).toHaveAttribute('aria-pressed', 'true');
  await expect(count(page, 'Done today')).toHaveText('2');
  await expect(count(page, 'This week')).toHaveText(String(inWeek));
  await expect(count(page, 'Last 30 days')).toHaveText('5'); // paint is 40 days old

  await rangeButton(page, '7 days').click();
  await expect(rangeButton(page, '7 days')).toHaveAttribute('aria-pressed', 'true');
  await expect(rangeButton(page, '30 days')).toHaveAttribute('aria-pressed', 'false');
  await expect(count(page, 'Last 7 days')).toHaveText('4'); // not laundry (10 days) or paint

  await rangeButton(page, 'All').click();
  await expect(count(page, 'All time')).toHaveText('6');
  // Today and this week do not follow the switch.
  await expect(count(page, 'Done today')).toHaveText('2');
  // The picture is described in words for a screen reader.
  // By category is the default: the lists' items sort by their words, then by the list title.
  await expect(dialog(page).getByRole('img', { name: /6 items cleaned up: Errands & shopping 3, Home & chores 1, Other 2\./ })).toBeVisible();
});

test('the feed fills as the loop runs, oldest item at the bottom, and names its list and board', async ({ page }) => {
  await seed(page);
  await openVisualizer(page);
  const rows = dialog(page).locator('.viz-feed li');
  await expect(rows.first()).toBeVisible({ timeout: 10000 });
  await expect(rows.last().locator('.viz-feed-text')).toHaveText('laundry'); // 10 days ago: the oldest in 30 days (a wave of two lands together, so it is the bottom row)
  await expect(rows.last().locator('.viz-feed-where')).toHaveText('Home & chores · Chores · Home'); // category, list, board
  // Later ones push in above it.
  await expect.poll(async () => rows.count(), { timeout: 8000 }).toBeGreaterThan(1);
});

test('switching to a shorter range part-way round the loop does not break it (no page error, it starts again from the oldest)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seed(page);
  await openVisualizer(page);
  await rangeButton(page, 'All').click();
  const rows = dialog(page).locator('.viz-feed li');
  // Five of the six have landed, more than the four a week holds.
  await expect.poll(async () => rows.count(), { timeout: 15000 }).toBeGreaterThanOrEqual(5);
  await rangeButton(page, '7 days').click();
  await expect(count(page, 'Last 7 days')).toHaveText('4');
  await expect(dialog(page)).toBeVisible();
  await expect(rows.first()).toBeVisible({ timeout: 5000 });
  await expect(rows.first().locator('.viz-feed-text')).toHaveText('sand'); // 2 days ago: the oldest within 7 days
  expect(errors).toEqual([]);
});

const groupButton = (page: Page, name: string) => dialog(page).getByRole('group', { name: 'Group by' }).getByRole('button', { name, exact: true });

test('an item with completed sub-items counts as its sub-items: the parent is not in the feed or the numbers', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seed(page, [['home', 'Tasks', 'Today', 0, ['call Sam', 'pay rent', 'boxes']], ['home', 'Tasks', 'solo', 0]]);
  await openVisualizer(page);
  await expect(count(page, 'Done today')).toHaveText('4'); // three sub-items and the plain item, not the parent
  const rows = dialog(page).locator('.viz-feed li');
  // The last row shows only for a moment before the loop starts over, so look often.
  await expect.poll(async () => rows.count(), { timeout: 8000, intervals: [100] }).toBe(4);
  await expect(dialog(page).locator('.viz-feed-text', { hasText: /^Today$/ })).toHaveCount(0);
  await expect(dialog(page).locator('.viz-feed-where', { hasText: 'Calls & messages' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('items with no meaning on their own (meow, nowww) are not counted, a short real task (gym) is', async ({ page }) => {
  await seed(page, [['home', 'Tasks', 'meow', 0], ['home', 'Tasks', 'nowww', 0], ['home', 'Tasks', 'gym', 0]]);
  await openVisualizer(page);
  await expect(count(page, 'Done today')).toHaveText('1');
  const rows = dialog(page).locator('.viz-feed li');
  await expect.poll(async () => rows.count(), { timeout: 8000 }).toBe(1);
  await expect(dialog(page).locator('.viz-feed-text', { hasText: /^gym$/ })).toHaveCount(1);
  await expect(dialog(page).locator('.viz-feed-text', { hasText: /meow|nowww/ })).toHaveCount(0);
});

test('wedges are categories by default; By board switches to boards, and the choice is remembered on this device', async ({ page }) => {
  await seed(page);
  await openVisualizer(page);
  await expect(groupButton(page, 'By category')).toHaveAttribute('aria-pressed', 'true');
  await expect(groupButton(page, 'By board')).toHaveAttribute('aria-pressed', 'false');

  await groupButton(page, 'By board').click();
  await expect(groupButton(page, 'By board')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog(page).getByRole('img', { name: /5 items cleaned up: Home 4, Garage 1/ })).toBeVisible();
  // The feed rows go back to list and board.
  await expect(dialog(page).locator('.viz-feed li').last().locator('.viz-feed-where')).toHaveText('Chores · Home', { timeout: 10000 });
  // The range is unchanged by it.
  await expect(rangeButton(page, '30 days')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('note-board:viz-group'))).toBe('board');

  // A reload (and a fresh open) keeps it.
  await page.reload();
  await fontsLoaded(page);
  await openVisualizer(page);
  await expect(groupButton(page, 'By board')).toHaveAttribute('aria-pressed', 'true');

  await groupButton(page, 'By category').click();
  await expect(dialog(page).getByRole('img', { name: /Errands & shopping 3/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('note-board:viz-group'))).toBe('category');
});

test('a saved choice that is not one of the two falls back to By category', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('note-board:viz-group', 'wedges'));
  await openVisualizer(page);
  await expect(groupButton(page, 'By category')).toHaveAttribute('aria-pressed', 'true');
});

test('with nothing cleaned up yet, it says so', async ({ page }) => {
  await openVisualizer(page);
  await expect(dialog(page).getByText('Nothing cleaned up yet in this range. Tick items and press Clean up.')).toBeVisible();
  await expect(count(page, 'Done today')).toHaveText('0');
  await expect(dialog(page).locator('.viz-feed li')).toHaveCount(0);
});

test('it only reads: the saved boards are the same after opening, looping and closing', async ({ page }) => {
  await seed(page);
  const saved = () => page.evaluate(() => localStorage.getItem('note-board:v1'));
  const before = await saved();
  await openVisualizer(page);
  await rangeButton(page, 'All').click();
  await expect(dialog(page).locator('.viz-feed li').first()).toBeVisible({ timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800); // longer than the save delay
  expect(await saved()).toBe(before);
  // Nothing to undo.
  await expect(page.locator('header.toolbar').getByRole('button', { name: 'Undo' })).toBeDisabled();
});

test('it takes the app\'s own colors: the color theme, light and dark; and the board keys stay off behind it', async ({ page }) => {
  /** The page behind the comb, a pixel of the honey on the tray's comb, and the app's own board color, as [r, g, b]. */
  const colors = () =>
    dialog(page).evaluate((el) => {
      const probe = document.createElement('i');
      document.body.append(probe);
      const rgb = (c: string) => c.match(/\d+/g)!.slice(0, 3).map(Number);
      const token = (name: string) => ((probe.style.color = `var(${name})`), rgb(getComputedStyle(probe).color));
      const out = { board: token('--canvas'), surface: token('--surface'), page: rgb(getComputedStyle(el.closest('.viz')!).backgroundColor), side: rgb(getComputedStyle(el.querySelector('.viz-info')!).backgroundColor) };
      probe.remove();
      return out;
    });
  const seen: string[] = [];
  for (const [mode, theme] of [['light', 'honey'], ['dark', 'honey'], ['light', 'ocean']]) {
    await page.evaluate(([m, t]) => (localStorage.setItem('note-board:theme', m), localStorage.setItem('note-board:color-theme', t)), [mode, theme]);
    await page.reload();
    await openVisualizer(page);
    const c = await colors();
    expect(c.page).toEqual(c.board);
    expect(c.side).toEqual(c.surface);
    if (mode === 'dark') expect(Math.max(...c.page)).toBeLessThan(50);
    else expect(Math.min(...c.page)).toBeGreaterThan(200);
    seen.push(String(c.page));
  }
  expect(new Set(seen).size).toBe(3);
  await page.keyboard.press('Control+a');
  await expect(page.locator('.card.selected')).toHaveCount(0);
});

/** Whether the picture is moving: two looks at the canvas, `ms` apart, that are not the same. */
const moving = async (page: Page, ms = 250) => {
  const look = () => dialog(page).locator('canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const first = await look();
  await page.waitForTimeout(ms);
  return (await look()) !== first;
};

const calm = (page: Page) => dialog(page).getByRole('button', { name: 'Calm', exact: true });

const speed = (page: Page, name: string) => dialog(page).getByRole('group', { name: 'Motion' }).getByRole('button', { name, exact: true });
/** Which of the four Motion buttons is pressed (there is always exactly one). */
const pressed = (page: Page) => dialog(page).getByRole('group', { name: 'Motion' }).locator('button[aria-pressed="true"]').allTextContents();
/** How many item cards show on the picture now (canvas drawing, so it publishes the number). */
const cardCount = async (page: Page) => Number(await dialog(page).locator('canvas').getAttribute('data-cards'));

test('with the system set to reduce motion the Visualizer still plays the full animation (owner, 2026-11-13)', async ({ page }) => {
  await seed(page);
  await openVisualizer(page);
  await expect(calm(page)).toHaveAttribute('aria-pressed', 'false');
  expect(await moving(page)).toBe(true);
});

test('Calm stops everything (the cells are just full, no cards) and is remembered after a reload', async ({ page }) => {
  await seed(page);
  await openVisualizer(page);
  await calm(page).click();
  expect(await pressed(page)).toEqual(['Calm']);
  expect(await page.evaluate(() => localStorage.getItem('note-board:viz-calm'))).toBe('1');
  await expect(dialog(page).locator('.viz-feed li')).toHaveCount(5);
  await page.waitForTimeout(300);
  expect(await moving(page, 600)).toBe(false);
  expect(await cardCount(page)).toBe(0);
  await page.reload();
  await fontsLoaded(page);
  await openVisualizer(page);
  expect(await pressed(page)).toEqual(['Calm']);
  await page.waitForTimeout(600);
  expect(await moving(page, 600)).toBe(false);
  // Pressing it again goes back to the speed from before.
  await calm(page).click();
  expect(await pressed(page)).toEqual(['Chaotic']);
  expect(await page.evaluate(() => localStorage.getItem('note-board:viz-calm'))).toBe('0');
  expect(await moving(page)).toBe(true);
});

test('Upbeat, Chaotic or Wild: it opens on Chaotic, and the choice is remembered on this device (owner, 2027-01-01)', async ({ page }) => {
  await seed(page);
  await openVisualizer(page);
  expect(await pressed(page)).toEqual(['Chaotic']);
  await speed(page, 'Wild').click();
  expect(await pressed(page)).toEqual(['Wild']);
  expect(await page.evaluate(() => localStorage.getItem('note-board:viz-speed'))).toBe('wild');
  await page.reload();
  await fontsLoaded(page);
  await openVisualizer(page);
  expect(await pressed(page)).toEqual(['Wild']);
  // From Calm, picking a speed starts it moving again.
  await calm(page).click();
  expect(await pressed(page)).toEqual(['Calm']);
  await speed(page, 'Upbeat').click();
  expect(await pressed(page)).toEqual(['Upbeat']);
  expect(await moving(page)).toBe(true);
});

test('a saved speed that is not one of the three falls back to Chaotic', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('note-board:viz-speed', 'warp'));
  await openVisualizer(page);
  expect(await pressed(page)).toEqual(['Chaotic']);
});

test('an unreadable saved Calm value means off', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('note-board:viz-calm', 'banana'));
  await openVisualizer(page);
  await expect(calm(page)).toHaveAttribute('aria-pressed', 'false');
});

test.describe('with motion on', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  const many: [string, string, string, number][] = Array.from({ length: 36 }, (_, i) => ['home', ['Groceries', 'Chores', 'Calls'][i % 3], `item ${i}`, i % 20]);

  test('up to 8 items show on cards at a time, and the list beside it holds the last 8, with no page error', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await seed(page, many);
    await openVisualizer(page);
    await expect.poll(() => cardCount(page), { timeout: 10000, intervals: [50] }).toBe(8);
    await expect(dialog(page).locator('.viz-feed li')).toHaveCount(8);
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      seen.push(await cardCount(page));
      await page.waitForTimeout(100);
    }
    expect(Math.max(...seen)).toBeLessThanOrEqual(8);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(5);
    expect(errors).toEqual([]);
  });

  test('a few items get one card each, and all stay in the list as it goes round', async ({ page }) => {
    await seed(page);
    await openVisualizer(page);
    await expect(dialog(page).locator('.viz-feed li')).toHaveCount(5);
    await page.waitForTimeout(1500);
    await expect(dialog(page).locator('.viz-feed li')).toHaveCount(5);
    expect(await cardCount(page)).toBeLessThanOrEqual(5);
  });
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } });

  test('a tile in the ⋯ sheet opens it: the comb on top, the numbers under it, nothing sticking out sideways', async ({ page }) => {
    await seed(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    const tile = page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Visualizer', exact: true });
    const t = (await tile.boundingBox())!;
    expect(t.height).toBeGreaterThanOrEqual(44);
    await tile.tap();
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
    const comb = (await dialog(page).locator('canvas').boundingBox())!;
    const numbers = (await count(page, 'Done today').boundingBox())!;
    expect(comb.y + comb.height).toBeLessThanOrEqual(numbers.y + 1);
    expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const close = (await dialog(page).getByRole('button', { name: 'Close' }).boundingBox())!;
    expect(close.width).toBeGreaterThanOrEqual(44);
    expect(close.height).toBeGreaterThanOrEqual(44);
    await dialog(page).getByRole('button', { name: 'Close' }).tap();
    await expect(dialog(page)).toHaveCount(0);
  });

  test('the comb takes about 70% of the screen, the switches are slim rows of 44px buttons above it, and the × stays in reach', async ({ page }) => {
    await seed(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Visualizer', exact: true }).tap();
    await expect(dialog(page)).toBeVisible();
    const comb = (await dialog(page).locator('.viz-stage').boundingBox())!;
    expect(comb.height).toBeGreaterThanOrEqual(780 * 0.6);
    const controls = (await dialog(page).locator('.viz-controls').boundingBox())!;
    expect(controls.y + controls.height).toBeLessThanOrEqual(comb.y + 1); // above the comb
    expect(controls.height).toBeLessThanOrEqual(44 * 3 + 40); // three rows at most: the range, the grouping, the speed
    for (const name of ['7 days', 'By category', 'Calm', 'Upbeat', 'Chaotic', 'Wild']) expect((await dialog(page).getByRole('button', { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const counts = await dialog(page).locator('.viz-count').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(counts).size).toBe(1); // the three counts share one row
    await dialog(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(dialog(page).getByRole('button', { name: 'Close' })).toBeInViewport();
  });

  test('with Reduce Motion on, the phone still plays full motion, and has a 44px Calm button that fits', async ({ page }) => {
    await seed(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Visualizer', exact: true }).tap();
    await expect(dialog(page)).toBeVisible();
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    expect(await moving(page)).toBe(true);
    const b = (await calm(page).boundingBox())!;
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.height).toBeGreaterThanOrEqual(44);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await calm(page).tap();
    await expect(calm(page)).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(300);
    expect(await moving(page, 600)).toBe(false);
  });
});

// The names round the comb (canvas text, so the drawing publishes how they read as `data-names`).
const NAMES: [string, string][] = [['buy milk', 'Shopping'], ['project meeting', 'Work'], ['call the bank', 'Calls'], ['clean the kitchen', 'Home'], ['gym workout', 'Health'], ['pay rent', 'Money'], ['read a book', 'Learning'], ['family dinner', 'Social'], ['something else', 'Misc']];

async function seedCategories(page: Page) {
  await page.evaluate((names) => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const entries = names.map(([text, list], i) => ({ item: { id: `i${i}`, text, done: true, children: [] }, fromCardId: `l${i}`, fromTitle: list, fromParentId: null }));
    localStorage.setItem('note-board:v1', JSON.stringify({ version: 6, home: 'home', boards: { home: { name: 'Home', snap: true, cards: { dn: { id: 'dn', kind: 'completed', color: 'stone', x: 0, y: 0, groups: [{ date, entries }] } }, columns: {}, order: ['dn'] } } }));
  }, NAMES);
  await page.reload();
  await fontsLoaded(page);
}

const combNames = async (page: Page) => (await dialog(page).locator('canvas').getAttribute('data-names'))!.split('|');

test('names: on a desktop window every name shows in full, none empty or just "…"', async ({ page }) => {
  await seedCategories(page);
  await openVisualizer(page);
  const labels = await combNames(page);
  expect(labels).toHaveLength(9);
  expect(labels).toContain('Errands & shopping');
  expect(labels).toContain('Calls & messages');
  expect(labels).toContain('Learning');
  expect(labels).toContain('Money & admin');
  for (const l of labels) expect(l).not.toMatch(/^…?$/);
});

/** Where the comb is: its middle and half width, and the size of the stage. */
const combBox = async (page: Page) => (await dialog(page).locator('canvas').getAttribute('data-comb'))!.split(',').map(Number);

test('the comb is big: it fills most of the stage width and stays whole on the stage', async ({ page }) => {
  await seedCategories(page);
  await openVisualizer(page);
  const [cx, cy, rx, w, h] = await combBox(page);
  expect(rx * 2).toBeGreaterThan(w * 0.7);
  expect(cx - rx).toBeGreaterThanOrEqual(0);
  expect(cx + rx).toBeLessThanOrEqual(w);
  expect(cy + rx * 0.62).toBeLessThanOrEqual(h);
});

test.describe('names on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } });

  test('are the short ones (Errands, not Errands & shopping), none empty or just "…"', async ({ page }) => {
    await seedCategories(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Visualizer', exact: true }).tap();
    await expect(dialog(page)).toBeVisible();
    const labels = await combNames(page);
    expect(labels).toHaveLength(9);
    for (const l of labels) {
      expect(l).not.toMatch(/^…?$/);
      expect(l.length).toBeGreaterThanOrEqual(4); // Work is a whole name
    }
    expect(labels).toContain('Errands');
    expect(labels).toContain('Learning');
    expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test('the comb takes most of the width on a phone', async ({ page }) => {
    await seedCategories(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Visualizer', exact: true }).tap();
    await expect(dialog(page)).toBeVisible();
    const [, , rx, w] = await combBox(page);
    expect(rx * 2).toBeGreaterThan(w * 0.7);
  });
});
