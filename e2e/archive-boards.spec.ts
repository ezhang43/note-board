import { expect, test, type Page } from '@playwright/test';
import { add, freshBoardEachTest } from './helpers';

// Archive finished boards (owner request, 2027-01-02): Boards › Archive this board takes the open board
// out of the menu with the boards inside it; Boards › Archived opens it again or brings it back.

freshBoardEachTest();

const boardName = (page: Page) => page.getByLabel('Board name');
const boardsButton = (page: Page) => page.getByRole('button', { name: 'Boards', exact: true });
const menu = (page: Page) => page.getByRole('menu', { name: 'Boards' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Archived boards' });
const notice = (page: Page) => page.locator('.notice-banner');
const listed = (page: Page) => menu(page).locator('.boards-open');

async function fromBoards(page: Page, item: string | RegExp) {
  await boardsButton(page).click();
  await menu(page).getByRole('menuitem', { name: item, exact: true }).click();
}

/** Home holds a card for Lisbon trip, which holds Food (with a note). Lisbon trip is open. */
async function lisbon(page: Page) {
  await boardName(page).fill('Home');
  await fromBoards(page, 'Add a sub-board here');
  await page.getByRole('button', { name: 'Open board' }).click();
  await boardName(page).fill('Lisbon trip');
  await fromBoards(page, 'Add a sub-board here');
  await page.getByRole('button', { name: 'Open board' }).click();
  await boardName(page).fill('Food');
  await add(page, 'Note');
  await page.keyboard.type('Pastel de nata');
  await page.getByRole('navigation', { name: 'Boards above this one' }).getByRole('button', { name: 'Back to Lisbon trip' }).click();
  await expect(boardName(page)).toHaveValue('Lisbon trip');
}

test('archives the open board with the board inside it; its card still opens it, and both are kept after a reload', async ({ page }) => {
  await lisbon(page);
  await fromBoards(page, 'Archive this board');
  await expect(boardName(page)).toHaveValue('Home');
  await expect(notice(page)).toContainText('“Lisbon trip” is archived. To bring it back: Boards › Archived.');
  await expect(page.locator('.board-card-count')).toHaveText('1 card · Archived');
  await boardsButton(page).click();
  await expect(listed(page)).toHaveText(['Home']);
  await expect(menu(page).getByRole('menuitem', { name: 'Archive this board' })).toHaveCount(0); // home is never archived
  await page.keyboard.press('Escape');

  await page.waitForTimeout(600); // the save
  await page.reload();
  await fromBoards(page, 'Archived 1');
  await expect(dialog(page)).toContainText('1 card · 1 board inside');
  await dialog(page).getByRole('button', { name: 'Bring back Lisbon trip' }).click();
  await expect(dialog(page)).toContainText('No archived boards.');
  await expect(dialog(page).getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(boardsButton(page)).toBeFocused();
  await expect(page.locator('.board-card-count')).toHaveText('1 card');
  await boardsButton(page).click();
  await expect(listed(page)).toHaveText(['Home', 'Lisbon trip', 'Food']);
  await expect(menu(page).getByRole('menuitem', { name: /^Archived/ })).toHaveCount(0);
  await listed(page).nth(2).click();
  await expect(page.getByLabel('Note text')).toHaveValue('Pastel de nata');
});

test('an archived board can be opened and brought back from its own menu, also from a board inside it', async ({ page }) => {
  await lisbon(page);
  await fromBoards(page, 'Archive this board');
  await fromBoards(page, 'Archived 1');
  await expect(dialog(page).getByRole('button', { name: 'Open Lisbon trip' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);
  await expect(boardName(page)).toHaveValue('Lisbon trip');
  await boardsButton(page).click();
  await expect(listed(page)).toHaveText(['Home', 'Lisbon tripArchived']);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Open board' }).click();
  await expect(boardName(page)).toHaveValue('Food');
  await fromBoards(page, 'Bring this board back');
  await expect(notice(page)).toContainText('“Food” is back in your boards.');
  await boardsButton(page).click();
  await expect(listed(page)).toHaveText(['Home', 'Lisbon trip', 'Food']);
});

test('search over all boards still finds an archived board by its name and what is on it', async ({ page }) => {
  await lisbon(page);
  await fromBoards(page, 'Archive this board');
  await page.keyboard.press('Control+f');
  await page.getByRole('searchbox', { name: 'Search the board' }).fill('nata');
  await page.getByRole('search').getByRole('button', { name: 'All boards', exact: true }).click();
  await expect(page.getByRole('search').getByRole('status')).toHaveText('1 of 1 · Food');
  // By its name too, though the menu doesn't list it; the app's own list of archived boards never is.
  await page.getByRole('searchbox', { name: 'Search the board' }).fill('lisbon');
  await expect(page.getByRole('search').getByRole('status')).toHaveText('1 of 1 · Lisbon trip');
  await page.getByRole('searchbox', { name: 'Search the board' }).fill('archived');
  await expect(page.getByRole('search').getByRole('status')).toHaveText('No matches');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true });

  test('archives and brings back, with big enough buttons and every row of the menu in reach', async ({ page }) => {
    for (const name of ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Lisbon trip']) {
      await fromBoards(page, 'New board');
      await boardName(page).fill(name);
    }
    await fromBoards(page, 'Archive this board');
    await fromBoards(page, 'Nine');
    await boardsButton(page).tap();
    const last = (await menu(page).getByRole('menuitem').last().boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(664);
    await expect(listed(page)).toHaveCount(10); // home and nine more: the list scrolls by itself
    await menu(page).getByRole('menuitem', { name: 'Archived 1', exact: true }).tap();
    const back = dialog(page).getByRole('button', { name: 'Bring back Lisbon trip' });
    expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await back.tap();
    await expect(dialog(page)).toContainText('No archived boards.');
  });
});
