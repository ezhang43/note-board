import { expect, test, type Page } from '@playwright/test';
import { add, cards, clickEmpty, freshBoardEachTest } from './helpers';

// Standard hotkeys (verdict H12, job 375): custom hotkeys were dropped. The five block actions
// always use their standard keys, any stale `note-board:hotkeys` entry is ignored and removed on
// start, and the Keyboard shortcuts panel lists them as plain text with no key buttons.

freshBoardEachTest();

const panel = (page: Page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' });

async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(panel(page)).toBeVisible();
}

test('ignores and removes saved custom hotkeys on start; standard keys work', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('note-board:theme', 'dark');
    localStorage.setItem(
      'note-board:hotkeys',
      JSON.stringify({
        duplicate: { key: 'k', mod: true, shift: true },
        delete: { key: 'g', mod: false, shift: false },
      }),
    );
  });
  await page.reload();

  // Stale custom hotkeys are removed; other device settings stay.
  const stored = await page.evaluate(() => ({
    hotkeys: localStorage.getItem('note-board:hotkeys'),
    theme: localStorage.getItem('note-board:theme'),
  }));
  expect(stored.hotkeys).toBeNull();
  expect(stored.theme).toBe('dark');

  // Add a note and leave its text box.
  await add(page, 'Note');
  await clickEmpty(page);

  // Ctrl+A selects all; Ctrl+Shift+K does nothing; Ctrl+D duplicates.
  await page.keyboard.press('Control+a');
  await expect(page.locator('.card.selected')).toHaveCount(1);
  await page.keyboard.press('Control+Shift+k');
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press('Control+d');
  await expect(cards(page)).toHaveCount(2);

  // Ctrl+C and Ctrl+V copy and paste the selection.
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(cards(page)).toHaveCount(3);

  // Saved custom delete key ('g') does nothing; Delete and Backspace delete the selection.
  await page.keyboard.press('g');
  await expect(cards(page)).toHaveCount(3);
  await page.keyboard.press('Delete');
  await expect(cards(page)).toHaveCount(2);

  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(cards(page)).toHaveCount(0);
});

test('ignores and removes junk or old Hand / Select hotkey data on start', async ({ page }) => {
  for (const raw of [
    '{oops',
    JSON.stringify({
      hand: { key: 'g', mod: false, shift: false },
      select: { key: 'h', mod: false, shift: false },
      duplicate: { key: 'k', mod: true, shift: false },
    }),
  ]) {
    await page.evaluate((value) => localStorage.setItem('note-board:hotkeys', value), raw);
    await page.reload();
    expect(await page.evaluate(() => localStorage.getItem('note-board:hotkeys'))).toBeNull();
  }

  await add(page, 'Note');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+d');
  await expect(cards(page)).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(cards(page)).toHaveCount(0);
});

test('the shortcuts panel lists the five actions as plain text with no key buttons or reset', async ({ page }) => {
  await openPanel(page);
  const dialog = panel(page);

  const rows: [string, string][] = [
    ['Ctrl+A', 'Select every card and container'],
    ['Ctrl+C', 'Copy the selection'],
    ['Ctrl+V', 'Paste the selection'],
    ['Ctrl+D', 'Duplicate the selection'],
    ['Delete', 'Delete the selection (Backspace too)'],
  ];

  for (const [key, description] of rows) {
    const row = dialog.locator('.shortcut', { hasText: description });
    await expect(row.locator('dt kbd')).toHaveText(key);
    await expect(row.locator('button')).toHaveCount(0);
  }

  await expect(dialog.locator('.key-button')).toHaveCount(0);
  await expect(dialog.getByText('Press a key…')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Reset to defaults' })).toHaveCount(0);
  // Only the Close button exists in the shortcuts dialog.
  await expect(dialog.getByRole('button')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
});
