import { expect, test, type Page } from '@playwright/test';
import { freshBoardEachTest } from './helpers';

// Owner request, 2026-12-20: Enter on the last item of the Main checklist adds a new item at the bottom; when that
// is below the panel's visible area, the panel scrolls down with it so the new line can be seen.

freshBoardEachTest();

const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });

/** True when the element is fully inside the panel's visible area. */
const inView = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const pane = el.closest('.checklist-panel') as HTMLElement;
    const a = el.getBoundingClientRect();
    const b = pane.getBoundingClientRect();
    return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  });

test('Enter on the last item scrolls the Main checklist to the new item', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  await expect(panel(page)).toBeVisible();
  for (let i = 0; i < 25; i++) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(`item ${i + 1}`);
  }
  // The list is taller than the panel, so the panel had to follow the cursor down.
  const scroller = await page.evaluate(() => {
    const pane = document.querySelector('.checklist-panel') as HTMLElement;
    return pane.scrollHeight > pane.clientHeight;
  });
  expect(scroller).toBe(true);
  await expect(page.locator(':focus')).toHaveValue('item 25');
  expect(await inView(page)).toBe(true);
});
