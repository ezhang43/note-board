import { expect, test, type Page } from '@playwright/test';
import { add, cards, freshBoardEachTest } from './helpers';

freshBoardEachTest();

const journalBtn = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Journal' });
const habitsBtn = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Habits' });
const journalPanel = (page: Page) => page.getByRole('complementary', { name: 'Journal' });

test('Insert today’s summary gathers completed items, habits, and weight in 1 undoable step without overwriting existing text', async ({ page }) => {
  // 1. Complete a checklist task (one cleaned up, one ticked today) on the board.
  await add(page, 'Checklist');
  await page.keyboard.type('Ship daily recap');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Buy coffee beans');
  await page.keyboard.press('Escape');

  const list = cards(page).first();
  await list.getByRole('checkbox').first().click();
  await list.getByRole('button', { name: 'Clean up' }).click();
  await list.getByRole('checkbox').first().click(); // ticked today, not cleaned up yet

  // 2. Log a habit tick and today's weight.
  await habitsBtn(page).click();
  const hPanel = page.getByRole('complementary', { name: 'Habits' });
  await hPanel.getByRole('button', { name: 'Add a habit' }).click();
  await hPanel.getByRole('textbox', { name: 'New habit' }).fill('Morning run');
  await hPanel.getByRole('textbox', { name: 'New habit' }).press('Enter');
  await hPanel.locator('.habit-day[aria-current="date"]').first().click();
  await hPanel.getByRole('textbox', { name: 'Weight in kg' }).fill('72.4');
  await hPanel.getByRole('button', { name: 'Save weight' }).click();

  // 3. Open Journal, type a reflection, then click "+ Insert today’s summary".
  await journalBtn(page).click();
  const editor = journalPanel(page).getByRole('textbox', { name: /^Journal, / }).first();
  await editor.click();
  await page.keyboard.type('Good energy this morning.');

  await journalPanel(page).getByRole('button', { name: '+ Insert today’s summary' }).click();

  await expect(editor).toContainText('Good energy this morning.');
  await expect(editor).toContainText('Today’s summary');
  await expect(editor).toContainText('Habits (1/1): Morning run');
  await expect(editor).toContainText('Weight: 72.4 kg');
  await expect(editor).toContainText('Done: Ship daily recap');
  await expect(editor).toContainText('Done: Buy coffee beans');

  // 4. One Ctrl+Z removes the entire inserted summary while preserving the earlier reflection.
  await page.keyboard.press('Control+z');
  await expect(editor).toContainText('Good energy this morning.');
  await expect(editor).not.toContainText('Today’s summary');
});

test('Insert today’s summary on a quiet day shows a polite status and never alters the note', async ({ page }) => {
  await journalBtn(page).click();
  const editor = journalPanel(page).getByRole('textbox', { name: /^Journal, / }).first();
  await journalPanel(page).getByRole('button', { name: '+ Insert today’s summary' }).click();
  await expect(journalPanel(page).getByRole('status')).toHaveText('Nothing logged for today yet.');
  await expect(editor).toHaveText('');
});
