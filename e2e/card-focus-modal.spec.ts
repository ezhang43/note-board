import { expect, test, type Page } from '@playwright/test';
import { add, box, cards, freshBoardEachTest } from './helpers';

freshBoardEachTest();

const modal = (page: Page) => page.getByRole('dialog', { name: /Focus/ });

test('Note card 3-state density: collapsed -> focus modal -> live edit -> Esc returns with zero layout shift', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('First paragraph on canvas');
  await page.keyboard.press('Escape');

  const card = cards(page).first();
  const before = await box(card);

  // Collapse card first (state 1), then jump straight into Focus Modal (state 3) from collapsed state!
  await card.hover();
  await card.getByRole('button', { name: 'Collapse card' }).click();
  await expect(card).toHaveClass(/collapsed/);

  await card.hover();
  await card.getByRole('button', { name: 'Focus card' }).click();
  await expect(modal(page)).toBeVisible();

  const editor = modal(page).getByLabel('Note text');
  await expect(editor).toHaveValue('First paragraph on canvas');
  await editor.fill('First paragraph on canvas\nSecond paragraph written in focus mode');

  // Escape closes focus modal; card stays collapsed in the exact same position with updated text.
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  await expect(card).toHaveClass(/collapsed/);

  await card.hover();
  await card.getByRole('button', { name: 'Expand card' }).click();
  await expect(card.locator('textarea')).toHaveValue('First paragraph on canvas\nSecond paragraph written in focus mode');
  const after = await box(card);
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
});

test('Checklist card can be edited, ticked, and extended with Enter inside Focus Modal', async ({ page }) => {
  await add(page, 'Checklist');
  await page.keyboard.type('Passport');
  await page.keyboard.press('Escape');

  const card = cards(page).first();
  await card.hover();
  await card.getByRole('button', { name: 'Focus card' }).click();
  await expect(modal(page)).toBeVisible();

  // Edit title and add a second item with Enter inside the focus modal (verifying twin-focus targets the modal, not the inert canvas card).
  await modal(page).getByLabel('List title').fill('Trip packing');
  const firstItem = modal(page).locator('[data-item-id] textarea').first();
  await firstItem.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('EU adapter');
  await expect(modal(page).locator('[data-item-id]')).toHaveCount(2);

  // Tick the first item inside the modal, then undo and redo with Ctrl+Z / Ctrl+Y right inside the modal.
  await modal(page).getByRole('checkbox').first().click();
  await expect(modal(page).locator('.title-count')).toHaveText('1/2');
  await page.keyboard.press('Control+z');
  await expect(modal(page).locator('.title-count')).toHaveText('0/2');
  await page.keyboard.press('Control+y');
  await expect(modal(page).locator('.title-count')).toHaveText('1/2');

  // Close by clicking Close button.
  await modal(page).getByRole('button', { name: 'Close focus mode' }).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(card.locator('[data-item-id]')).toHaveCount(2);
  await expect(card.locator('.title-count')).toHaveText('1/2');
  await expect(card.getByLabel('List title')).toHaveValue('Trip packing');
});

test('board Delete shortcut never deletes the card behind an open Focus Modal', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('Protected note');
  await page.keyboard.press('Escape');

  const card = cards(page).first();
  await card.hover();
  await card.getByRole('button', { name: 'Focus card' }).click();
  await expect(modal(page)).toBeVisible();

  // Move focus to the Close button (not a text field) and press Delete -> card behind modal stays safe.
  await modal(page).getByRole('button', { name: 'Close focus mode' }).focus();
  await page.keyboard.press('Delete');
  await expect(modal(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(cards(page)).toHaveCount(1);
});
