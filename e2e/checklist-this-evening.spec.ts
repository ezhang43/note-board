import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, fontsLoaded, freshBoardEachTest, toggleCompleted } from './helpers';

freshBoardEachTest();

const button = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const eveningSection = (page: Page) => panel(page).getByRole('region', { name: 'This Evening', exact: true });
const eveningHead = (page: Page) => eveningSection(page).getByRole('button', { name: /This Evening/ });
const laterSection = (page: Page) => panel(page).getByRole('region', { name: 'Later', exact: true });
const boardCards = (page: Page) => page.locator('.canvas [data-card-id]');
const mainSheet = (page: Page) => panel(page).locator('.checklist-sheet').first();
const items = (l: Locator) => l.getByLabel('Item text');
const texts = (l: Locator) => items(l).evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
const box = async (l: Locator) => (await l.boundingBox())!;

async function openWith(page: Page, list: string[]) {
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  for (const [i, t] of list.entries()) {
    if (i) await page.keyboard.press('Enter');
    await page.keyboard.type(t);
  }
}

test('This Evening sits between main list and Later, supports 1-click move + immediate Ctrl+Z without touching board, collapses across reload, and stays hidden', async ({ page }) => {
  // Add a note on the board behind the panel so any stray Ctrl+Z that leaks to the board is immediately caught.
  await add(page, 'Note');
  await page.keyboard.type('Board note stays safe');
  await page.keyboard.press('Escape');

  await openWith(page, ['Review PRs', 'Water plants']);
  await expect(eveningSection(page)).toBeVisible();
  await expect(eveningHead(page)).toHaveAttribute('aria-expanded', 'true');

  // Visually positioned between the main checklist and Later.
  const mainBox = await box(mainSheet(page).locator('[data-item-id]').last());
  const evBox = await box(eveningHead(page));
  const laterBox = await box(laterSection(page));
  expect(evBox.y).toBeGreaterThanOrEqual(mainBox.y + mainBox.height);
  expect(laterBox.y).toBeGreaterThanOrEqual(evBox.y + evBox.height);

  // Desktop geometry check: moon button never overlaps the textarea, trash button, or drag grip.
  const secondRow = mainSheet(page).locator('[data-item-id]').nth(1);
  await secondRow.hover();
  const moonBtn = secondRow.getByRole('button', { name: 'Move to This Evening' });
  const trashBtn = secondRow.getByRole('button', { name: 'Delete item' });
  const gripBtn = secondRow.getByRole('button', { name: 'Drag item' });
  const textBox = await box(secondRow.getByLabel('Item text'));
  const moonBox = await box(moonBtn);
  const trashBox = await box(trashBtn);
  const gripBox = await box(gripBtn);
  expect(textBox.x + textBox.width).toBeLessThanOrEqual(trashBox.x + 1);
  expect(trashBox.x + trashBox.width).toBeLessThanOrEqual(gripBox.x + 1);
  expect(gripBox.x + gripBox.width).toBeLessThanOrEqual(moonBox.x + 1);

  // 1-click moon button moves "Water plants" into This Evening; immediate Ctrl+Z (no manual panel.focus!) undoes the move and leaves the board untouched.
  await moonBtn.click();
  await expect.poll(() => texts(mainSheet(page))).toEqual(['Review PRs']);
  await expect.poll(() => texts(eveningSection(page))).toEqual(['Water plants']);

  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(mainSheet(page))).toEqual(['Review PRs', 'Water plants']);
  await expect(eveningSection(page).getByLabel('Add an evening item')).toBeVisible();
  await expect(boardCards(page)).toHaveCount(1);

  // Keyboard-only flow: focus the moon button, press Enter, then Ctrl+Z immediately undoes the checklist move (not the board).
  await secondRow.getByRole('button', { name: 'Move to This Evening' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => texts(eveningSection(page))).toEqual(['Water plants']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(mainSheet(page))).toEqual(['Review PRs', 'Water plants']);
  await expect(boardCards(page)).toHaveCount(1);

  // Redo, then move back to Daytime using the Sun button.
  await page.keyboard.press('Control+y');
  await expect.poll(() => texts(eveningSection(page))).toEqual(['Water plants']);
  const evRow = eveningSection(page).locator('[data-item-id]').first();
  await evRow.hover();
  await evRow.getByRole('button', { name: 'Move to daytime' }).click();
  await expect.poll(() => texts(mainSheet(page))).toEqual(['Review PRs', 'Water plants']);

  // Typing directly into This Evening saves, collapses, and persists across reload while staying hidden from Boards menu.
  await eveningSection(page).getByLabel('Add an evening item').click();
  await page.keyboard.type('Stretch & read');
  await expect(eveningHead(page).getByLabel('0 of 1 done')).toBeVisible();
  await eveningHead(page).click();
  await expect(eveningHead(page)).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: /Main checklist/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.reload();
  await fontsLoaded(page);
  await button(page).click();
  await expect(eveningHead(page)).toHaveAttribute('aria-expanded', 'false');
  await eveningHead(page).click();
  await expect.poll(() => texts(eveningSection(page))).toEqual(['Stretch & read']);
});

test('Clean up sweeps This Evening items and unticking restores them back to This Evening', async ({ page }) => {
  await openWith(page, ['Day task']);
  await eveningSection(page).getByLabel('Add an evening item').click();
  await page.keyboard.type('Evening walk');
  await eveningSection(page).locator('[data-item-id]').first().getByLabel('Done').click();

  await panel(page).getByRole('button', { name: 'Clean up' }).click();
  await expect.poll(() => texts(eveningSection(page))).toEqual(['']);

  await toggleCompleted(page);
  const done = page.getByRole('complementary', { name: 'Completed', exact: true });
  await expect(done.locator('.completed-entry', { hasText: 'Evening walk' }).locator('.completed-from')).toHaveText('This Evening');
  await done.getByRole('checkbox', { name: 'Send "Evening walk" back to This Evening' }).click();
  await expect.poll(() => texts(eveningSection(page))).toContain('Evening walk');
});

test.describe('phone layout for This Evening', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('moon button has a 44px touch width and never overlaps textarea or drag grip on a phone', async ({ page }) => {
    await page.locator('.phone-top-button[aria-label="Checklist"]').tap();
    await expect(panel(page)).toBeVisible();
    await mainSheet(page).getByLabel('Item text').tap();
    await page.keyboard.type('Evening stretch');

    const row = mainSheet(page).locator('[data-item-id]').first();
    const moonBtn = row.getByRole('button', { name: 'Move to This Evening' });
    const gripBtn = row.getByRole('button', { name: 'Drag item' });
    const textBox = await box(row.getByLabel('Item text'));
    const gripBox = await box(gripBtn);
    const moonBox = await box(moonBtn);
    expect(moonBox.width).toBeGreaterThanOrEqual(44);
    expect(textBox.x + textBox.width).toBeLessThanOrEqual(gripBox.x + 1);
    expect(gripBox.x + gripBox.width).toBeLessThanOrEqual(moonBox.x + 1);

    await moonBtn.tap();
    await expect.poll(() => texts(eveningSection(page))).toEqual(['Evening stretch']);
  });
});
