import { expect, test } from '@playwright/test';
import { freshBoardEachTest, toggleDark } from './helpers';

// Owner request: the app and toolbar take on the app icon's warm yellow, so it all feels like one thing. Since the owner's
// "Honey Block" pick (2026-12-26) the toolbar is solid honey, the website's own; in dark mode a deep shade of it, and the
// window's own bar stays the board's color, so it can be told from the toolbar (owner request 2026-12-27).

freshBoardEachTest();

test('the toolbar shows the BusyAnts ant and is honey, under a window bar in the board’s color', async ({ page }) => {
  const toolbar = page.locator('.toolbar');
  await expect(toolbar.getByRole('link', { name: 'BusyAnts website' }).locator('img.toolbar-logo')).toBeVisible();
  await expect(toolbar).toHaveCSS('background-color', 'rgb(255, 207, 63)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FAF3E1');
});

test('dark mode has a deep, calm toolbar', async ({ page }) => {
  await toggleDark(page);
  await expect(page.locator('.toolbar')).toHaveCSS('background-color', 'rgb(58, 52, 36)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#15130D');
});
