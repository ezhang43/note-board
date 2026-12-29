import { expect, test, type Locator, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

// Job 389 (owner request): on a phone the Checklist, Calendar and Journal open from icon buttons at the right end
// of the top bar (Checklist, Calendar, Journal, left to right), not from tiles in the ⋯ panel. Calendar shows only
// when signed in. Each is pressed while its panel is open, and pressing it again closes the panel.

test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 800 } });

const tag = () => Math.random().toString(36).slice(2, 8);
const bar = (page: Page) => page.locator('header.toolbar.phone');
const top = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });
const box = async (l: Locator) => (await l.boundingBox())!;
const more = (page: Page) => page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true });
const checklist = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const journal = (page: Page) => page.getByRole('complementary', { name: 'Journal' });
const calendar = (page: Page) => page.getByRole('complementary', { name: 'Google Calendar' });

async function openSignedIn(page: Page) {
  await page.goto(`/?signed-in&demo-user=Top${tag()}`);
  await fontsLoaded(page);
}
async function openLocal(page: Page) {
  await page.goto('/');
  await fontsLoaded(page);
}

test('signed in: Checklist, Calendar, Journal sit at the right end of the top bar, in that order, each a 44px icon button with a name and a tooltip', async ({ page }) => {
  await openSignedIn(page);
  const names = ['Checklist', 'Calendar', 'Journal'];
  const b = [];
  for (const name of names) {
    const button = top(page, name);
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('title', name);
    await expect(button.locator('svg')).toBeVisible();
    expect((await button.innerText()).trim()).toBe(''); // icon only
    b.push(await box(button));
  }
  for (const x of b) {
    expect(x.width).toBeGreaterThanOrEqual(44);
    expect(x.height).toBeGreaterThanOrEqual(44);
  }
  // Left to right, side by side, one after the other.
  expect(b[1].x).toBeGreaterThan(b[0].x + b[0].width - 1);
  expect(b[2].x).toBeGreaterThan(b[1].x + b[1].width - 1);
  expect(b[1].y).toBe(b[0].y);
  expect(b[2].y).toBe(b[0].y);
  // They are the last things in the bar, after the Boards button and the board name, and inside the top bar and the window.
  const boards = await box(bar(page).getByRole('button', { name: 'Boards' }));
  const name = await box(bar(page).getByLabel('Board name'));
  expect(boards.x + boards.width).toBeLessThanOrEqual(b[0].x + 1);
  expect(name.x + name.width).toBeLessThanOrEqual(b[0].x + 1);
  const header = await box(bar(page));
  for (const x of b) {
    expect(x.y).toBeGreaterThanOrEqual(header.y);
    expect(x.y + x.height).toBeLessThanOrEqual(header.y + header.height + 0.5);
  }
  expect(b[2].x + b[2].width).toBeLessThanOrEqual(375);
});

test('signed out: no Calendar button, so Checklist and Journal only', async ({ page }) => {
  await openLocal(page);
  await expect(top(page, 'Checklist')).toBeVisible();
  await expect(top(page, 'Journal')).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Calendar' })).toHaveCount(0);
  const c = await box(top(page, 'Checklist'));
  const j = await box(top(page, 'Journal'));
  expect(j.x).toBeGreaterThan(c.x + c.width - 1);
});

test('each opens its panel, shows pressed while open, and pressing it again closes the panel; one panel at a time', async ({ page }) => {
  await openSignedIn(page);
  const panels = { Checklist: checklist(page), Calendar: calendar(page), Journal: journal(page) };
  for (const name of ['Checklist', 'Calendar', 'Journal'] as const) {
    await expect(top(page, name)).toHaveAttribute('aria-pressed', 'false');
    await top(page, name).tap();
    await expect(panels[name]).toBeVisible();
    await expect(top(page, name)).toHaveAttribute('aria-pressed', 'true');
    // The pressed one reads as pressed (the tinted look the toolbar's pressed buttons have).
    expect(await top(page, name).evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    for (const other of Object.keys(panels) as (keyof typeof panels)[]) if (other !== name) await expect(panels[other]).toHaveCount(0);
    await top(page, name).tap();
    await expect(panels[name]).toHaveCount(0);
    await expect(top(page, name)).toHaveAttribute('aria-pressed', 'false');
  }
  // Opening another one swaps the panel (the earlier one's button lets go).
  await top(page, 'Journal').tap();
  await expect(journal(page)).toBeVisible();
  await top(page, 'Checklist').tap();
  await expect(checklist(page)).toBeVisible();
  await expect(journal(page)).toHaveCount(0);
  await expect(top(page, 'Journal')).toHaveAttribute('aria-pressed', 'false');
  await expect(top(page, 'Checklist')).toHaveAttribute('aria-pressed', 'true');
});

test('the top bar buttons work with the ⋯ panel open: it closes and the panel opens', async ({ page }) => {
  await openSignedIn(page);
  await more(page).tap();
  await expect(page.getByRole('dialog', { name: 'More' })).toBeVisible();
  await top(page, 'Journal').tap();
  await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
  await expect(journal(page)).toBeVisible();
});

test('the ⋯ panel no longer has Checklist, Calendar or Journal tiles', async ({ page }) => {
  await openSignedIn(page);
  await more(page).tap();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet).toBeVisible();
  for (const name of ['Checklist', 'Google Calendar', 'Calendar', 'Journal']) await expect(sheet.getByRole('button', { name, exact: true })).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`fits 320px wide with no sideways scroll, ${theme} mode: a long board name shrinks with … and the buttons stay`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ colorScheme: theme });
    await openSignedIn(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const name = bar(page).getByLabel('Board name');
    await name.fill('A very long board name that cannot possibly fit in a phone top bar');
    await name.blur();
    const before = await box(top(page, 'Checklist'));
    const j = await box(top(page, 'Journal'));
    expect(before.x).toBeGreaterThanOrEqual(0);
    expect(j.x + j.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await bar(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const n = await box(name);
    expect(n.width).toBeGreaterThan(30); // the name keeps some room
    expect(n.x + n.width).toBeLessThanOrEqual(before.x + 1); // and ends before the buttons
    expect(await name.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
    // The buttons are still pressable.
    await top(page, 'Journal').tap();
    await expect(journal(page)).toBeVisible();
  });
}

test('opened from the keyboard with the ⋯ panel open, the panel opens and ⋯ closes (it does not stay open under it)', async ({ page }) => {
  await openSignedIn(page);
  await more(page).tap();
  await expect(page.getByRole('dialog', { name: 'More' })).toBeVisible();
  await top(page, 'Checklist').focus();
  await page.keyboard.press('Enter');
  await expect(checklist(page)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
});

test.describe('a narrow window with a mouse (it can hover)', () => {
  test.use({ hasTouch: false, isMobile: false });

  test('the open panel’s button keeps its pressed look under a resting pointer', async ({ page }) => {
    await openSignedIn(page);
    const button = top(page, 'Journal');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(0, 400); // off the button: the pressed look without a hover
    const css = () => button.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, edge: getComputedStyle(el).borderTopColor }));
    const pressed = await css();
    expect(pressed.bg).not.toBe('rgba(0, 0, 0, 0)');
    await button.hover();
    expect(await css()).toEqual(pressed);
  });
});

test('the buttons sit still when a panel opens (the top bar does not shift)', async ({ page }) => {
  await openSignedIn(page);
  const before = await Promise.all(['Checklist', 'Calendar', 'Journal'].map((n) => box(top(page, n))));
  await top(page, 'Calendar').tap();
  await expect(calendar(page)).toBeVisible();
  const after = await Promise.all(['Checklist', 'Calendar', 'Journal'].map((n) => box(top(page, n))));
  expect(after).toEqual(before);
});
