import { devices, expect, test, type Page } from '@playwright/test';
import { arrange, freshBoardEachTest } from './helpers';

// Lock a card or container in place (owner request 2027-01-02: "lock a card in place").

const KEY = 'note-board:v1';
const note = (id: string, x: number, y: number) => ({ id, kind: 'note', color: 'butter', collapsed: false, x, y, w: null, h: null, text: id });

async function open(page: Page) {
  const board = { name: 'Locks', snap: true, cards: { a: note('a', 0, 0), b: note('b', 320, 0) }, columns: {}, order: ['a', 'b'] };
  await page.addInitScript(([key, data]) => !localStorage.getItem(key) && localStorage.setItem(key, data), [KEY, JSON.stringify({ version: 9, home: 'home', boards: { home: board } })] as const);
  await page.goto('/');
  await expect(page.locator('[data-card-id]')).toHaveCount(2);
}
const card = (page: Page, id: string) => page.locator(`[data-card-id="${id}"]`);
const at = (page: Page, id: string) => card(page, id).evaluate((el: HTMLElement) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top) }));
const padlock = (page: Page, id: string) => card(page, id).getByRole('button', { name: 'Unlock card' });
const press = (page: Page, id: string) => card(page, id).click({ position: { x: 30, y: 12 } });

async function drag(page: Page, id: string, dx: number, dy: number) {
  const r = (await card(page, id).boundingBox())!;
  await page.mouse.move(r.x + 30, r.y + 12);
  await page.mouse.down();
  await page.mouse.move(r.x + 30 + dx, r.y + 12 + dy, { steps: 8 });
  await page.mouse.up();
}

test.describe('on a computer', () => {
  freshBoardEachTest();
  test.beforeEach(async ({ page }) => open(page));

  test('a locked card shows a padlock, cannot be dragged or resized, and the padlock unlocks it', async ({ page }) => {
    await press(page, 'a');
    await (await arrange(page)).getByRole('button', { name: 'Lock in place' }).click();
    await expect(padlock(page, 'a')).toBeVisible();
    await expect(card(page, 'a').getByRole('button', { name: 'Resize card' })).toHaveCount(0);
    const [aWas, bWas] = [await card(page, 'a').boundingBox(), await card(page, 'b').boundingBox()];
    await drag(page, 'a', 100, 200);
    expect(await at(page, 'a')).toEqual({ x: 0, y: 0 });
    // The drag moved the board instead: both cards went together.
    const [aNow, bNow] = [(await card(page, 'a').boundingBox())!, (await card(page, 'b').boundingBox())!];
    expect([aNow.x - aWas!.x, bNow.x - bWas!.x]).toEqual([100, 100]);
    await padlock(page, 'a').click();
    await expect(padlock(page, 'a')).toHaveCount(0);
    await drag(page, 'a', 0, 200);
    expect((await at(page, 'a')).y).toBe(200);
  });

  test('typing in a locked card still works, the lock survives a reload, and undo takes it off', async ({ page }) => {
    await press(page, 'a');
    await (await arrange(page)).getByRole('button', { name: 'Lock in place' }).click();
    await card(page, 'a').locator('textarea').click();
    await page.keyboard.type('!');
    await expect(card(page, 'a').locator('textarea')).toHaveValue('a!');
    await page.reload();
    await expect(padlock(page, 'a')).toBeVisible();
    await press(page, 'a');
    await expect((await arrange(page)).getByRole('button', { name: 'Unlock', exact: true })).toBeVisible();
    await (await arrange(page)).getByRole('button', { name: 'Unlock', exact: true }).click();
    await page.keyboard.press('Control+z');
    await expect(padlock(page, 'a')).toBeVisible();
  });

  test('Same width still resizes the other card when the first one is locked, and Line up is faded', async ({ page }) => {
    await press(page, 'a');
    await (await arrange(page)).getByRole('button', { name: 'Lock in place' }).click();
    await page.keyboard.press('Escape');
    await card(page, 'b').click({ position: { x: 30, y: 12 }, modifiers: ['Control'] });
    const menu = await arrange(page);
    await expect(menu.getByRole('button', { name: 'Same width' })).not.toHaveAttribute('aria-disabled', 'true');
    await expect(menu.getByRole('button', { name: 'Line up' })).toHaveAttribute('aria-disabled', 'true');
  });

  test('a card dropped on a locked one goes beside it', async ({ page }) => {
    await press(page, 'a');
    await (await arrange(page)).getByRole('button', { name: 'Lock in place' }).click();
    await press(page, 'b');
    await drag(page, 'b', -300, 10);
    expect(await at(page, 'a')).toEqual({ x: 0, y: 0 });
    expect(await at(page, 'b')).not.toEqual({ x: 20, y: 0 });
  });
});

test.describe('on a phone', () => {
  const { defaultBrowserType: _type, ...pixel } = devices['Pixel 7'];
  test.use(pixel);

  test('⋯ locks the selected card, and its padlock is 44px to press', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+a');
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More' }).tap();
    await page.getByRole('button', { name: 'Lock in place' }).tap();
    await expect(padlock(page, 'a')).toBeVisible();
    const area = await padlock(page, 'a').evaluate((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el, '::before');
      const k = r.width / (el as HTMLElement).offsetWidth;
      return [(r.width - k * (parseFloat(s.left) + parseFloat(s.right))) / k, (r.height - k * (parseFloat(s.top) + parseFloat(s.bottom))) / k];
    });
    for (const side of area) expect(side).toBeGreaterThanOrEqual(43.9);
  });

  test('on a collapsed card the padlock stays clear of the trash button', async ({ page }) => {
    await open(page);
    await press(page, 'a');
    await card(page, 'a').getByRole('button', { name: 'Collapse card' }).tap();
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More' }).tap();
    await page.getByRole('button', { name: 'Lock in place' }).tap();
    await expect(padlock(page, 'a')).toBeVisible();
    await page.keyboard.press('Escape');
    await card(page, 'a').getByRole('button', { name: 'Delete card' }).tap();
    await expect(card(page, 'a')).toHaveCount(0);
  });

  test('in the phone’s list a locked card keeps its padlock inside the screen, and pressing it unlocks', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Control+a');
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More' }).tap();
    await page.getByRole('button', { name: 'Lock in place' }).tap();
    await page.getByRole('button', { name: 'List view' }).tap();
    await expect(page.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
    await card(page, 'a').getByRole('button', { name: 'Collapse card' }).tap();
    const width = page.viewportSize()!.width;
    for (const id of ['a', 'b']) {
      const r = (await padlock(page, id).boundingBox())!;
      expect(r.x + r.width).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: 'test-results/lock-list.png' });
    await padlock(page, 'a').tap();
    await expect(padlock(page, 'a')).toHaveCount(0);
  });
});
