import { expect, test, type Locator, type Page } from '@playwright/test';
import { fontsLoaded, freshBoardEachTest, toggleCompleted } from './helpers';

freshBoardEachTest();

const button = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const eveningSection = (page: Page) => panel(page).getByRole('region', { name: 'This Evening', exact: true });
const eveningHead = (page: Page) => eveningSection(page).getByRole('button', { name: /This Evening/ });
const laterSection = (page: Page) => panel(page).getByRole('region', { name: 'Later', exact: true });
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

test('This Evening sits between main list and Later, supports 1-click move + undo, collapses across reload, and stays hidden', async ({ page }) => {
  await openWith(page, ['Review PRs', 'Water plants']);
  await expect(eveningSection(page)).toBeVisible();
  await expect(eveningHead(page)).toHaveAttribute('aria-expanded', 'true');

  // Visually positioned between the main checklist and Later.
  const mainBox = await box(mainSheet(page).locator('[data-item-id]').last());
  const evBox = await box(eveningHead(page));
  const laterBox = await box(laterSection(page));
  expect(evBox.y).toBeGreaterThanOrEqual(mainBox.y + mainBox.height);
  expect(laterBox.y).toBeGreaterThanOrEqual(evBox.y + evBox.height);

  // 1-click moon button moves "Water plants" into This Evening in 1 undoable step.
  const secondRow = mainSheet(page).locator('[data-item-id]').nth(1);
  await secondRow.hover();
  await secondRow.getByRole('button', { name: 'Move to This Evening' }).click();
  await expect.poll(() => texts(mainSheet(page))).toEqual(['Review PRs']);
  await expect.poll(() => texts(eveningSection(page))).toEqual(['Water plants']);

  // Ctrl+Z moves it straight back to Daytime.
  await panel(page).focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => texts(mainSheet(page))).toEqual(['Review PRs', 'Water plants']);
  await expect(eveningSection(page).getByLabel('Add an evening item')).toBeVisible();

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
