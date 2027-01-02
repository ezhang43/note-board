import { expect, test, type Page } from '@playwright/test';
import { add, cards, freshBoardEachTest } from './helpers';

// Rearranging and archiving habits (owner request, 2027-01-02): a grip on a habit's row drags it to a new
// place in the Week view, Alt+Up / Alt+Down moves it for the keyboard in any view, and Archive habit in its ⋯
// menu takes it out of the list, with its ticks kept, until it is restored.

freshBoardEachTest();

const panel = (page: Page) => page.getByRole('complementary', { name: 'Habits' });
const open = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Habits', exact: true }).click();
const rows = (page: Page) => panel(page).locator('.habit');
const row = (page: Page, i: number) => rows(page).nth(i);
const grip = (page: Page, i: number) => row(page, i).locator('.habit-grip');
const nameBox = (page: Page, i: number) => row(page, i).getByRole('textbox', { name: 'Habit name' });
const names = (page: Page) => rows(page).getByRole('textbox', { name: 'Habit name' }).evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
const archive = (page: Page) => panel(page).locator('.habits-archived');

async function addHabits(page: Page, ...list: string[]) {
  const box = panel(page).getByRole('textbox', { name: 'New habit' });
  if ((await box.count()) === 0) await panel(page).getByRole('button', { name: 'Add a habit' }).click();
  for (const n of list) {
    await box.fill(n);
    await box.press('Enter');
  }
  await expect(rows(page)).toHaveCount(list.length);
}

/** Drags row `from` by its grip so it lands over row `over`, with the mouse in small steps. */
async function drag(page: Page, from: number, over: number) {
  await row(page, from).hover();
  const g = (await grip(page, from).boundingBox())!;
  const target = (await row(page, over).boundingBox())!;
  const x = g.x + g.width / 2;
  await page.mouse.move(x, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, target.y > g.y ? target.y + target.height - 4 : target.y + 4, { steps: 10 });
  await page.mouse.up();
}

const menu = async (page: Page, i: number, name: string, item: string) => {
  await row(page, i).hover();
  await row(page, i).getByRole('button', { name: `More for ${name}` }).click();
  await row(page, i).getByRole('button', { name: item, exact: true }).click();
};

test('dragging a habit by its grip moves it with its ticks; Ctrl+Z and Ctrl+Y step it; a reload keeps the order', async ({ page }) => {
  await open(page);
  await addHabits(page, 'A', 'B', 'C');
  const today = (i: number) => row(page, i).locator('.habit-day[aria-current="date"]');
  await today(0).click();
  await drag(page, 0, 2);
  expect(await names(page)).toEqual(['B', 'C', 'A']);
  await expect(today(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(today(0)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+z');
  expect(await names(page)).toEqual(['A', 'B', 'C']);
  await page.keyboard.press('Control+y');
  expect(await names(page)).toEqual(['B', 'C', 'A']);
  await drag(page, 2, 1);
  expect(await names(page)).toEqual(['B', 'A', 'C']);
  // A press without moving, or a drag back to where it was, moves nothing.
  await grip(page, 1).click();
  const g = (await grip(page, 1).boundingBox())!;
  await page.mouse.move(g.x + 4, g.y + 8);
  await page.mouse.down();
  await page.mouse.move(g.x + 4, g.y + 70, { steps: 5 });
  await page.mouse.move(g.x + 4, g.y + 8, { steps: 5 });
  await page.mouse.up();
  expect(await names(page)).toEqual(['B', 'A', 'C']);
  await page.waitForTimeout(400);
  await page.reload();
  await open(page);
  expect(await names(page)).toEqual(['B', 'A', 'C']);
});

test('Ctrl+Z straight after a drag undoes it, wherever the keyboard was before', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('on home');
  await page.keyboard.press('Escape');
  await open(page);
  await addHabits(page, 'A', 'B', 'C');
  await expect(panel(page).getByRole('textbox', { name: 'New habit' })).toBeFocused();
  await drag(page, 0, 2);
  expect(await names(page)).toEqual(['B', 'C', 'A']);
  await page.keyboard.press('Control+z');
  expect(await names(page)).toEqual(['A', 'B', 'C']);
  // With the keyboard on the board behind, its own last change is left alone.
  await page.getByTestId('canvas').click({ position: { x: 300, y: 500 } });
  await drag(page, 2, 0);
  expect(await names(page)).toEqual(['C', 'A', 'B']);
  await page.keyboard.press('Control+z');
  expect(await names(page)).toEqual(['A', 'B', 'C']);
  await expect(cards(page)).toContainText('on home');
});

test('a drag cut off without the button going up (the window lost the mouse) moves nothing, and the next one works', async ({ page }) => {
  await open(page);
  await addHabits(page, 'A', 'B', 'C');
  await row(page, 0).hover();
  const g = (await grip(page, 0).boundingBox())!;
  await page.mouse.move(g.x + 8, g.y + 14);
  await page.mouse.down();
  await page.mouse.move(g.x + 8, g.y + 100, { steps: 5 });
  await expect(panel(page).locator('.habit.lifted')).toHaveCount(1);
  await grip(page, 0).evaluate((el) => el.releasePointerCapture(1));
  await page.mouse.move(g.x + 8, g.y + 104);
  await expect(panel(page).locator('.habit.lifted')).toHaveCount(0);
  await page.mouse.up();
  expect(await names(page)).toEqual(['A', 'B', 'C']);
  await drag(page, 0, 1);
  expect(await names(page)).toEqual(['B', 'A', 'C']);
});

test('Alt+Down and Alt+Up move a habit in any view, and the keyboard stays on it; one habit has no grip', async ({ page }) => {
  await open(page);
  await addHabits(page, 'A');
  await expect(grip(page, 0)).toHaveCount(0);
  await nameBox(page, 0).focus();
  await page.keyboard.press('Alt+ArrowDown');
  expect(await names(page)).toEqual(['A']);
  await panel(page).getByRole('textbox', { name: 'New habit' }).fill('B');
  await page.keyboard.press('Enter');
  await expect(grip(page, 0)).toHaveCount(1);
  await nameBox(page, 0).focus();
  await page.keyboard.press('Alt+ArrowDown');
  expect(await names(page)).toEqual(['B', 'A']);
  await expect(nameBox(page, 1)).toBeFocused();
  await expect(page.getByTestId('announcer')).toHaveText(/Moved “A” to place 2 of 2/);
  await page.keyboard.press('Alt+ArrowDown'); // at the end
  expect(await names(page)).toEqual(['B', 'A']);
  // Month has no grip (two calendars can sit side by side); the keys still work, from the ⋯ button too.
  await panel(page).getByRole('button', { name: 'Month', exact: true }).click();
  await expect(grip(page, 0)).toHaveCount(0);
  await row(page, 1).getByRole('button', { name: 'More for A' }).focus();
  await page.keyboard.press('Alt+ArrowUp');
  expect(await names(page)).toEqual(['A', 'B']);
  await expect(row(page, 0).getByRole('button', { name: 'More for A' })).toBeFocused();
});

test('Archive habit takes it out of the list and the count; Archived keeps it, and Restore brings back every tick', async ({ page }) => {
  await open(page);
  await addHabits(page, 'Walk', 'Read');
  await expect(archive(page)).toHaveCount(0); // nothing archived, nothing shown
  await row(page, 0).locator('.habit-day[aria-current="date"]').click();
  await expect(panel(page).locator('.habits-sub')).toContainText('1 of 2 done');
  await menu(page, 0, 'Walk', 'Archive habit');
  expect(await names(page)).toEqual(['Read']);
  await expect(panel(page).locator('.habits-sub')).toContainText('0 of 1 done');
  await expect(page.locator('.undo-toast')).toContainText('Archived the habit “Walk”');
  // Folded at first; opened, it says how many days are kept. Nothing there can be ticked.
  await expect(archive(page).locator('summary')).toHaveText('Archived · 1');
  await expect(archive(page).getByRole('button', { name: 'Restore “Walk”' })).toBeHidden();
  await archive(page).locator('summary').click();
  await expect(archive(page).getByRole('listitem')).toContainText('Walk');
  await expect(archive(page).getByRole('listitem')).toContainText('1 day');
  await expect(archive(page).locator('.habit-day')).toHaveCount(0);
  // Kept after a reload, and the Habits board is still not in the Boards menu.
  await page.waitForTimeout(400);
  await page.reload();
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'Habits' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await open(page);
  expect(await names(page)).toEqual(['Read']);
  await archive(page).locator('summary').click();
  await archive(page).getByRole('button', { name: 'Restore “Walk”' }).click();
  expect(await names(page)).toEqual(['Read', 'Walk']);
  await expect(row(page, 1).locator('.habit-day[aria-current="date"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(archive(page)).toHaveCount(0);
  // Ctrl+Z works in the panel straight after, as the keyboard stayed in it.
  await page.keyboard.press('Control+z');
  expect(await names(page)).toEqual(['Read']);
});

test('the Undo message takes an archive back to its old place; an archived habit can be deleted, with Undo', async ({ page }) => {
  await open(page);
  await addHabits(page, 'Walk', 'Read');
  await menu(page, 0, 'Walk', 'Archive habit');
  await page.locator('.undo-toast').getByRole('button', { name: 'Undo' }).click();
  expect(await names(page)).toEqual(['Walk', 'Read']);
  await menu(page, 0, 'Walk', 'Archive habit');
  await archive(page).locator('summary').click();
  await archive(page).getByRole('button', { name: 'Delete “Walk”' }).click();
  await expect(archive(page)).toHaveCount(0);
  await expect(page.locator('.undo-toast')).toContainText('Deleted the habit “Walk”');
  await page.locator('.undo-toast').getByRole('button', { name: 'Undo' }).click();
  await expect(archive(page).locator('summary')).toHaveText('Archived · 1');
});

test('with every habit archived the sheet says so, and a new one can be added', async ({ page }) => {
  await open(page);
  await addHabits(page, 'Walk');
  await menu(page, 0, 'Walk', 'Archive habit');
  await expect(panel(page)).toContainText('No habits in your list');
  await expect(panel(page)).not.toContainText('No habits yet');
  await addHabits(page, 'Read');
  await expect(archive(page).locator('summary')).toHaveText('Archived · 1');
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the grip, Restore and Delete are at least 44px to press, and the grip is always shown', async ({ page }) => {
    await page.getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('button', { name: 'Habits', exact: true }).tap();
    await addHabits(page, 'Walk', 'Read', 'Stretch');
    const g = (await grip(page, 0).boundingBox())!;
    expect(Math.min(g.width, g.height)).toBeGreaterThanOrEqual(44);
    expect(Number(await grip(page, 0).evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0.5);
    await row(page, 0).getByRole('button', { name: 'More for Walk' }).tap();
    await row(page, 0).getByRole('button', { name: 'Archive habit', exact: true }).tap();
    await archive(page).locator('summary').tap();
    for (const name of ['Restore “Walk”', 'Delete “Walk”']) {
      const b = (await archive(page).getByRole('button', { name }).boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.width).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test.describe('on a wide phone, where the names sit beside the ticks', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 430, height: 900 } });

  test('the grip fills its own row, no more: its dots are level with the ticks and it covers nothing of the row above', async ({ page }) => {
    await page.getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('button', { name: 'Habits', exact: true }).tap();
    await addHabits(page, 'Walk', 'Read', 'Stretch');
    for (const i of [0, 1, 2]) {
      const r = (await row(page, i).boundingBox())!;
      const g = (await grip(page, i).boundingBox())!;
      expect(g.width).toBeGreaterThanOrEqual(44);
      expect(g.height).toBeGreaterThanOrEqual(44);
      expect(g.y).toBeGreaterThanOrEqual(r.y);
      expect(g.y + g.height).toBeLessThanOrEqual(r.y + r.height + 0.5);
      const tick = (await row(page, i).locator('.habit-tk').first().boundingBox())!;
      expect(Math.abs(g.y + g.height / 2 - (tick.y + tick.height / 2))).toBeLessThanOrEqual(1);
      // The name starts clear of it.
      expect((await nameBox(page, i).boundingBox())!.x).toBeGreaterThanOrEqual(g.x + g.width - 4);
    }
  });
});
