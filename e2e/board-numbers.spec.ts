import { expect, test, type Page } from '@playwright/test';
import { freshBoardEachTest } from './helpers';

// Ctrl+1 … Ctrl+9 open the boards in Boards menu order (owner request, 2027-01-03).

freshBoardEachTest();

const boardName = (page: Page) => page.getByLabel('Board name');

async function newBoard(page: Page, name: string) {
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New board' }).click();
  await boardName(page).fill(name);
  await boardName(page).blur();
}

test('Ctrl+number opens that board in the Boards menu, also while typing, and does nothing past the last', async ({ page }) => {
  await boardName(page).fill('Home');
  await boardName(page).blur();
  await newBoard(page, 'Trips');
  await newBoard(page, 'Recipes');

  // The menu's own order: home first, then the other boards (not necessarily as they were made).
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  const [first, second, third] = await page.locator('.boards-open').allInnerTexts();
  expect(first).toBe('Home');
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+1');
  await expect(boardName(page)).toHaveValue(first);
  await expect(page.getByRole('status')).toContainText('Switched to Home');
  await page.keyboard.press('Control+3');
  await expect(boardName(page)).toHaveValue(third);
  await page.keyboard.press('Control+9');
  await expect(boardName(page)).toHaveValue(third);

  await boardName(page).focus();
  await page.keyboard.press('Control+2');
  await expect(boardName(page)).toHaveValue(second);
  await expect(boardName(page)).not.toBeFocused();
});

test('Ctrl+number keeps the browser from switching tabs, and is listed in the shortcuts panel', async ({ page }) => {
  await page.evaluate(() => {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Digit5') document.body.dataset.prevented = String(e.defaultPrevented);
    });
  });
  await page.keyboard.press('Control+5');
  await expect(page.locator('body')).toHaveAttribute('data-prevented', 'true');

  await page.keyboard.press('?');
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(list).toContainText('Ctrl+1 … Ctrl+9');
});

test('Ctrl+number is taken over in the Search box too', async ({ page }) => {
  await boardName(page).fill('Home');
  await boardName(page).blur();
  await newBoard(page, 'Trips');
  await page.keyboard.press('Control+1');
  await page.keyboard.press('Control+f');
  await page.keyboard.type('xyz');
  await page.keyboard.press('Control+2');
  await expect(boardName(page)).toHaveValue('Trips');
});
