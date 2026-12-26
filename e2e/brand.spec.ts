import { expect, test } from '@playwright/test';
import { freshBoardEachTest, toggleDark } from './helpers';

// Owner request: the app and toolbar take on the app icon's warm yellow, so it all feels like one thing. Since the owner's
// "Honey Block" pick (2026-12-26) the toolbar is solid honey, the website's own, in light and in dark mode.

freshBoardEachTest();

test('the toolbar shows the BusyAnts ant and is honey, with the window bar to match', async ({ page }) => {
  const toolbar = page.locator('.toolbar');
  await expect(toolbar.getByRole('link', { name: 'BusyAnts website' }).locator('img.toolbar-logo')).toBeVisible();
  await expect(toolbar).toHaveCSS('background-color', 'rgb(255, 207, 63)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FFCF3F');
});

test('dark mode keeps the honey toolbar', async ({ page }) => {
  await toggleDark(page);
  await expect(page.locator('.toolbar')).toHaveCSS('background-color', 'rgb(255, 207, 63)');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FFCF3F');
});
