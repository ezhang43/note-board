import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, box, clickEmpty, freshBoardEachTest, toggleCompleted, toggleHistory, togglePanel } from './helpers';

// A cozier app (owner pick, 2027-01-01: "changes 1 through 5"). Its colors are in honey-block, color-themes and
// src/model/theme.test.ts; here are the ants in the empty places, and the rest one when today's checklist is done.

freshBoardEachTest();

const checklist = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const ant = (l: Locator) => l.locator('svg.ant');
const allDone = (page: Page) => checklist(page).getByText('All done for today');
const list = (page: Page) => checklist(page).locator('.checklist-sheet').first();
const section = (page: Page, name: string) => checklist(page).getByRole('region', { name, exact: true });
const ticks = (l: Locator) => l.getByRole('checkbox');

/** Opens the Checklist panel and types these items into its main list. */
async function checklistWith(page: Page, items: string[]) {
  await togglePanel(page, 'Checklist');
  await list(page).getByLabel('Item text').first().click();
  for (const [i, text] of items.entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(text);
  }
}

test('an ant with a card stands over the templates of an empty board, and nothing is ever drawn on a board with blocks', async ({ page }) => {
  const start = page.locator('.empty-start');
  await expect(ant(start)).toBeVisible();
  await expect(ant(start)).toHaveAttribute('aria-hidden', 'true');
  await add(page, 'Note');
  await clickEmpty(page);
  await expect(page.locator('.canvas svg.ant')).toHaveCount(0);
});

test('Habits with no habits and Completed with nothing in it each have an ant, gone once there is something to show', async ({ page }) => {
  await togglePanel(page, 'Habits');
  const habits = page.getByRole('complementary', { name: 'Habits', exact: true });
  await expect(ant(habits)).toBeVisible();
  await habits.getByRole('button', { name: 'Add a habit' }).click();
  await page.keyboard.type('Stretch');
  await page.keyboard.press('Enter');
  await expect(habits.getByText('No habits yet')).toHaveCount(0);
  await expect(ant(habits)).toHaveCount(0);

  await toggleCompleted(page);
  const completed = page.getByRole('complementary', { name: 'Completed' });
  await expect(ant(completed)).toBeVisible();
  await expect(completed.getByText('Ticked items stay in their list.')).toBeVisible();
});

test('the Checklist says "All done for today" once its list and This Evening are all ticked', async ({ page }) => {
  await checklistWith(page, ['Water plants', 'Call Mum']);
  await expect(allDone(page)).toHaveCount(0);
  await ticks(list(page)).nth(0).click();
  await expect(allDone(page)).toHaveCount(0);

  // The item being ticked, and everything above, stays where it is.
  const last = list(page).locator('[data-item-id]').nth(1);
  const before = await box(last);
  await ticks(list(page)).nth(1).click();
  await expect(allDone(page)).toBeVisible();
  await expect(checklist(page).getByText('Put your feet up.')).toBeVisible();
  await expect(ant(checklist(page))).toBeVisible();
  expect(await box(last)).toEqual(before);

  // Something left for this evening: not done yet. Typing there moves nothing either.
  const evening = section(page, 'This Evening');
  const empty = evening.getByLabel('Add an evening item');
  const at = (await box(empty)).y;
  await empty.click();
  await page.keyboard.type('Lock up');
  await expect(allDone(page)).toHaveCount(0);
  expect((await box(evening.getByLabel('Item text').first())).y).toBe(at);
  await ticks(evening).first().click();
  await expect(allDone(page)).toBeVisible();

  // Later isn't today.
  await section(page, 'Later').getByLabel('Add a later item').click();
  await page.keyboard.type('Paint the shed');
  await expect(allDone(page)).toBeVisible();

  // Unticked again, it goes; cleaned up, the list is empty and it goes too.
  await ticks(list(page)).nth(0).click();
  await expect(allDone(page)).toHaveCount(0);
  await ticks(list(page)).nth(0).click();
  await expect(allDone(page)).toBeVisible();
  await checklist(page).getByRole('button', { name: 'Clean up', exact: true }).click();
  await expect(allDone(page)).toHaveCount(0);
});

test('"All done for today" shows with This Evening folded and counts no Won’t do items, and not over an old version', async ({ page }) => {
  await checklistWith(page, ['Water plants', 'Old plan']);
  // Only a Won't do item and an open one, then only Won't do items: nothing has been done today.
  await ticks(list(page)).nth(1).click({ modifiers: ['Alt'] });
  await expect(allDone(page)).toHaveCount(0);
  await ticks(list(page)).nth(0).click({ modifiers: ['Alt'] });
  await expect(ticks(list(page)).nth(0)).toHaveAccessibleName(/^Won’t do/);
  await expect(allDone(page)).toHaveCount(0);
  await ticks(list(page)).nth(0).click(); // open again
  await ticks(list(page)).nth(0).click(); // ticked, beside the Won't do item
  await expect(allDone(page)).toBeVisible();

  const fold = section(page, 'This Evening').getByRole('button', { name: /This Evening/ });
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(allDone(page)).toBeVisible();

  // An old version of the checklist's own board: the panel only shows the list, read-only.
  await page.mouse.click(1000, 820);
  await page.keyboard.press('Control+f');
  const search = page.getByRole('searchbox', { name: 'Search the board' });
  await search.fill('Water plants');
  await page.getByRole('search').getByRole('button', { name: 'All boards', exact: true }).click();
  await search.press('Enter');
  await expect(page.getByLabel('Board name')).toHaveValue('Main checklist');
  await page.keyboard.press('Escape');
  await expect(allDone(page)).toBeVisible();
  await toggleHistory(page);
  await page.getByRole('complementary', { name: 'Version history' }).getByRole('region').getByRole('button').last().click();
  await expect(page.getByRole('region', { name: 'Looking at an earlier version' })).toBeVisible();
  await expect(allDone(page)).toHaveCount(0);
});

test('"All done for today" fades in after a click but not after a key, and a list’s own full count never fades', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await checklistWith(page, ['Water plants']);
  const fades = (l: Locator) => l.evaluate((el) => getComputedStyle(el).transitionProperty.includes('opacity') && parseFloat(getComputedStyle(el).transitionDuration) > 0);
  await ticks(list(page)).first().click();
  expect(await fades(checklist(page).locator('.ant-rest'))).toBe(true);
  await ticks(list(page)).first().press('Space'); // open again
  await expect(allDone(page)).toHaveCount(0);
  await ticks(list(page)).first().press('Space');
  await expect(allDone(page)).toBeVisible();
  expect(await fades(checklist(page).locator('.ant-rest'))).toBe(false);

  await add(page, 'Checklist');
  await page.keyboard.type('Milk');
  const card = page.locator('.card').first();
  await card.getByRole('checkbox').first().click();
  const count = card.locator('.title-count.all-done');
  await expect(count).toHaveText('1/1');
  expect(await fades(count)).toBe(false);
});

test('an item from Later dropped on "All done for today" goes to This Evening, which it ends', async ({ page }) => {
  await checklistWith(page, ['Water plants']);
  await section(page, 'Later').getByLabel('Add a later item').click();
  await page.keyboard.type('Paint the shed');
  await ticks(list(page)).first().click();
  await expect(allDone(page)).toBeVisible();

  const row = section(page, 'Later').locator('[data-item-id]').first();
  await row.hover();
  const from = await box(row.getByRole('button', { name: 'Drag item' }));
  const to = await box(ant(checklist(page)));
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(section(page, 'This Evening').getByLabel('Item text').first()).toHaveValue('Paint the shed');
  await expect(allDone(page)).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('the ants fit the screen: the first templates are still seen on an empty board, and no panel scrolls sideways', async ({ page }) => {
    await expect(ant(page.locator('.empty-start'))).toBeVisible();
    const tile = await box(page.getByRole('button', { name: /^Weekly plan/ }));
    expect(tile.y + tile.height).toBeLessThan(844 - 80);
    await page.locator('header.toolbar.phone').getByRole('button', { name: 'Checklist', exact: true }).tap();
    await list(page).getByLabel('Item text').first().tap();
    await page.keyboard.type('Water plants');
    await ticks(list(page)).first().tap();
    await expect(allDone(page)).toBeVisible();
    expect(await checklist(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  });
});
