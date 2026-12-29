import { expect, test, type Route } from '@playwright/test';
import { cards, fontsLoaded, freshBoardEachTest } from './helpers';

// Regression tests for the everyday bugs from the December 29, 2026 review.

const tag = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (d: Date) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

test.describe('everyday bugs (low-risk)', () => {
  freshBoardEachTest();

  test('1. calendar event title time is kept when the repeating-series question opens', async ({ page }) => {
    const pinned = new Date(2026, 10, 15, 12, 0);
    await page.clock.setFixedTime(pinned);
    await page.setExtraHTTPHeaders({ 'x-demo-today': dayKey(pinned) });
    await page.goto(`/?demo-user=Cal${tag()}`);
    await fontsLoaded(page);
    await page.locator('.corner-controls').getByRole('button', { name: 'Google Calendar' }).click();
    const cal = page.getByRole('complementary', { name: 'Google Calendar' });
    const today = cal.getByRole('region', { name: dayLabel(pinned) });
    // Create a repeating event first, then edit its title with a time so the "which events?" question opens.
    await today.getByRole('button', { name: `Add event on ${dayLabel(pinned)}` }).click();
    const form = cal.getByRole('form');
    await form.getByLabel('Title').fill('Standup');
    await form.getByLabel('Repeat').selectOption('daily');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    await expect(today.getByRole('button', { name: /Standup/ })).toBeVisible();

    await today.getByRole('button', { name: /Standup/ }).click();
    await cal.getByRole('dialog').getByRole('button', { name: 'Edit event' }).click();
    await form.getByLabel('Title').fill('Dinner 8pm');
    await form.getByRole('button', { name: 'Save' }).click();
    const question = cal.getByRole('alertdialog', { name: 'Save changes to which events?' });
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Only this event' }).click();
    await expect(form).toHaveCount(0);
    await expect(today.getByRole('button', { name: '8 – 9pm Dinner' })).toBeVisible();
    await expect(today.getByRole('button', { name: /Dinner 8pm/ })).toHaveCount(0);
  });

  test('2. Visualizer Cancel after switching range does not start a new automatic AI sort', async ({ page }) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST' };
    await page.evaluate(() => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const older = new Date(d.getTime() - 15 * 86400_000);
      const oldDate = `${older.getFullYear()}-${pad(older.getMonth() + 1)}-${pad(older.getDate())}`;
      const entry = (id: string, text: string) => ({ item: { id, text, done: true, children: [] }, fromCardId: 'l1', fromTitle: 'List', fromParentId: null });
      const ws = {
        version: 6,
        home: 'home',
        boards: {
          home: {
            name: 'Home',
            snap: true,
            cards: {
              done: { id: 'done', kind: 'completed', color: 'stone', x: 0, y: 0, groups: [{ date: today, entries: [entry('i1', 'milk')] }, { date: oldDate, entries: [entry('i2', 'paint wall')] }] },
            },
            columns: {},
            order: ['done'],
          },
        },
      };
      localStorage.setItem('note-board:v1', JSON.stringify(ws));
      localStorage.setItem('note-board:ai-key', 'sk-ant-api03-SECRET-abcd1234');
      localStorage.setItem('note-board:ai-key-user', '');
      localStorage.setItem('note-board:viz-ai-auto', '1');
    });
    let calls = 0;
    let releaseFirst: () => void = () => {};
    await page.route('https://api.anthropic.com/**', async (r: Route) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      calls += 1;
      if (calls === 1) {
        await new Promise<void>((res) => {
          releaseFirst = res;
        });
      }
      return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ categories: ['Food'], labels: [{ i: 0, c: 0 }] }) }] }) });
    });
    await page.reload();
    await fontsLoaded(page);
    await page.locator('header.toolbar').getByRole('button', { name: 'Visualizer', exact: true }).click();
    const dlg = page.getByRole('dialog', { name: 'Visualizer' });
    await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(calls).toBe(1);
    // Switch date range while first sort is in flight, then click Cancel.
    await dlg.getByRole('button', { name: '7 days' }).click();
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    releaseFirst();
    await page.waitForTimeout(400);
    expect(calls).toBe(1);
  });

  test('5. Boards menu opened with keyboard moves focus into the menu on ArrowDown instead of nudging selected card', async ({ page }) => {
    await page.locator('header.toolbar').getByRole('button', { name: 'Note', exact: true }).click();
    await page.keyboard.press('Escape');
    const card = cards(page).first();
    const before = await card.boundingBox();
    const boardsBtn = page.locator('header.toolbar').getByRole('button', { name: 'Boards', exact: true });
    await boardsBtn.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Boards' });
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    const after = await card.boundingBox();
    expect(after!.y).toBe(before!.y);
  });

  test('6. phone Search input stays wide (>= 150px) even with long result text', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.evaluate(() => {
      const ws = {
        version: 6,
        home: 'home',
        boards: {
          home: {
            name: 'Weekend Planning For Our Summer Vacation Board',
            snap: true,
            cards: {
              c1: {
                id: 'c1',
                kind: 'todo',
                title: 'Tasks',
                x: 40,
                y: 40,
                w: 280,
                items: [{ id: 'p1', text: 'Parent', done: false, collapsed: true, children: [{ id: 'ch1', text: 'needle here', done: false, children: [] }] }],
              },
            },
            columns: {},
            order: ['c1'],
          },
        },
      };
      localStorage.setItem('note-board:v1', JSON.stringify(ws));
    });
    await page.reload();
    await fontsLoaded(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Search', exact: true }).click();
    const input = page.getByRole('search').getByLabel('Search the board');
    await input.fill('needle');
    await expect(page.locator('.find-count')).toContainText('1 of 1');
    const box = await input.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(150);
  });

  test('7. opening File menu closes Color menu so both are never open at once', async ({ page }) => {
    await page.locator('header.toolbar').getByRole('button', { name: /Color/ }).click();
    await expect(page.getByRole('group', { name: 'Colors' })).toBeVisible();
    await page.locator('header.toolbar').getByRole('button', { name: 'File', exact: true }).click();
    await expect(page.getByRole('menu', { name: 'File' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Colors' })).toHaveCount(0);
  });

  test('10. Journal note stays open while typing across midnight', async ({ page }) => {
    const beforeMidnight = new Date(2026, 9, 14, 23, 59, 55);
    await page.clock.install({ time: beforeMidnight });
    await page.goto('/');
    await fontsLoaded(page);
    await page.locator('.corner-controls').getByRole('button', { name: 'Journal', exact: true }).click();
    const journal = page.getByRole('complementary', { name: 'Journal' });
    const editor = journal.getByRole('textbox', { name: /^Journal, / }).first();
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.type('Before midnight ');
    // Advance past midnight into the next day and keep typing.
    await page.clock.setSystemTime(new Date(2026, 9, 15, 0, 0, 10));
    await page.keyboard.type('and after midnight');
    await expect(editor).toBeVisible();
    await expect(editor).toContainText('Before midnight and after midnight');
  });

  test('14. on a phone, opening a panel closes the Search bar instead of hiding it behind the panel', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await fontsLoaded(page);
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('search')).toBeVisible();
    await page.locator('header.toolbar.phone').getByRole('button', { name: 'Checklist', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Checklist', exact: true })).toBeVisible();
    await expect(page.getByRole('search')).toHaveCount(0);
  });
});

test.describe('welcome tour dark mode', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('4. welcome tour dims the board darkly in dark mode instead of washing it with cream', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('note-board:theme', 'dark'));
    await page.goto('/');
    await fontsLoaded(page);
    await expect(page.locator('.tour-spot')).toBeVisible();
    const shadow = await page.locator('.tour-spot').evaluate((el) => getComputedStyle(el).boxShadow);
    // Extract the dim backdrop color (the 100vmax shadow); in dark mode it must be dark, not cream rgb(251, 246, 230).
    const matches = [...shadow.matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)];
    const last = matches[matches.length - 1];
    expect(last, `expected rgb color in box-shadow: ${shadow}`).toBeTruthy();
    expect(Number(last[1])).toBeLessThan(100);
    expect(Number(last[2])).toBeLessThan(100);
    expect(Number(last[3])).toBeLessThan(100);
  });
});
