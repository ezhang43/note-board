import { expect, test, type Page } from '@playwright/test';
import { add, arrange, box, clickEmpty, cleanUpButton, fontsLoaded, freshBoardEachTest, toggleCompleted } from './helpers';

// Owner request (2027-01-02): "Bring back clean up into the main toolbar as a clickable button". It had been in the
// Arrange menu since 2026-10-16; now it is a button of its own again, at every computer width, and nowhere else up there.

freshBoardEachTest();

const toolbar = (page: Page) => page.locator('header.toolbar');
const items = (page: Page) => page.locator('[data-card-id]').getByLabel('Item text');

/** One list, its first item ticked. */
async function tickedList(page: Page) {
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.type('milk');
  await page.keyboard.press('Enter');
  await page.keyboard.type('bread');
  await page.locator('[data-card-id]').getByRole('checkbox', { name: 'Done: milk' }).click();
}

// 1707 is the owner's own screen (3840px at 225%).
for (const width of [1707, 1280, 1024, 768]) {
  test(`one click on the toolbar's Clean up moves the ticked items to Completed, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await expect(cleanUpButton(page)).toHaveAttribute('aria-disabled', 'true'); // nothing ticked yet
    await expect(cleanUpButton(page)).toHaveAttribute('title', /^Clean up: nothing/);
    await tickedList(page);
    await expect(cleanUpButton(page)).not.toHaveAttribute('aria-disabled');
    await expect(cleanUpButton(page)).toHaveAttribute('title', /^Clean up: move .*Ctrl\+Shift\+C/);

    await cleanUpButton(page).click();
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toHaveValue('bread');
    await expect(cleanUpButton(page)).toHaveAttribute('aria-disabled', 'true');
    await toggleCompleted(page);
    await expect(page.getByRole('complementary', { name: 'Completed' }).locator('.completed-text')).toHaveText(['milk']);

    await page.keyboard.press('Control+z'); // one step back, as before
    await expect(items(page)).toHaveCount(2);
  });
}

test('Clean up sits right after Arrange, and is no longer inside it', async ({ page }) => {
  const menu = await arrange(page);
  await expect(menu.getByRole('button', { name: 'Snap to grid' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Clean up' })).toHaveCount(0);
  const a = await box(toolbar(page).getByRole('button', { name: 'Arrange', exact: true }));
  const c = await box(cleanUpButton(page));
  expect(c.x).toBeGreaterThanOrEqual(a.x + a.width);
  expect(c.x - (a.x + a.width)).toBeLessThan(12);
  expect(c.height).toBe(a.height);
});

test('Clean up shows its broom and its words, and only the broom under 1180px (the path to a sub-board needs the room)', async ({ page }) => {
  const words = cleanUpButton(page).locator('.tb-label');
  for (const [width, shown] of [[1707, true], [1180, true], [1179, false], [600, false]] as const) {
    await page.setViewportSize({ width, height: 800 });
    await expect(cleanUpButton(page).locator('svg')).toBeVisible();
    await expect(words, `${width}px`).toBeVisible({ visible: shown });
  }
});

test('the toolbar still fits at 600px and at 881px inside a sub-board with a long name', async ({ page }) => {
  await page.goto(`/?signed-in&demo-user=Clean${Math.random().toString(36).slice(2, 8)}`);
  await fontsLoaded(page);
  await page.getByLabel('Board name').fill('A fairly long name for the home board');
  await toolbar(page).getByRole('button', { name: 'Boards', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add a sub-board here' }).click();
  await page.locator('[data-card-id]').first().getByRole('button', { name: 'Open board' }).click();
  await page.getByLabel('Board name').fill('A fairly long sub-board name');
  for (const width of [600, 661, 881, 1180]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await toolbar(page).evaluate((el) => el.scrollWidth <= el.clientWidth), `fits at ${width}px`).toBe(true);
    const more = await box(toolbar(page).getByRole('button', { name: 'More', exact: true }));
    expect(more.x + more.width, `⋯ inside the window at ${width}px`).toBeLessThanOrEqual(width);
    // The way back up can still be read and pressed: the new button doesn't squeeze it away.
    expect((await box(toolbar(page).locator('.board-path'))).width, `the path at ${width}px`).toBeGreaterThanOrEqual(40);
  }
});

// Code review (2027-01-02): like Undo and Redo, it is pressed without taking the cursor out of the text. In the Arrange
// menu no board key acted after a press; out here Backspace would have gone to the card, and deleted it.
test('pressing Clean up while typing keeps the cursor in the text, so Backspace never deletes the card', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Note');
  await page.keyboard.type('hello');
  await cleanUpButton(page).click({ force: true }); // faded: nothing to clean up
  await expect(page.getByLabel('Note text')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(page.getByLabel('Note text')).toHaveValue('hell');

  await tickedList(page);
  await items(page).last().click();
  await cleanUpButton(page).click(); // and when it does clean up
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(items(page)).toHaveValue('brea');
  await expect(page.locator('[data-card-id]')).toHaveCount(2);
});
