import { expect, test } from '@playwright/test';
import { add, clickEmpty, fontsLoaded, freshBoardEachTest } from './helpers';

freshBoardEachTest();

test('#05 Won’t Do: Alt+click and Ctrl+Alt+Enter mark cancelled, exclude from count, persist across reload, and Clean up / restore cleanly', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.type('Ship v1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Old scope');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Write docs');

  const card = page.locator('.card.selected');
  const rows = card.locator('[data-item-id]');
  await expect(card.locator('.title-count')).toHaveText('0/3');

  // Tick first item -> 1/3.
  await rows.nth(0).getByRole('checkbox').click();
  await expect(card.locator('.title-count')).toHaveText('1/3');

  // Alt+click second item -> Won't do, excluded from count (now 1/2!).
  await rows.nth(1).getByRole('checkbox').click({ modifiers: ['Alt'] });
  await expect(rows.nth(1)).toHaveClass(/wont-do/);
  await expect(rows.nth(1).getByRole('checkbox')).toHaveAccessibleName('Won’t do: Old scope');
  await expect(card.locator('.title-count')).toHaveText('1/2');

  // Review M1: Alt+click on an ALREADY TICKED checkbox marks it Won't do (unchecked), and one normal click reopens it cleanly.
  await rows.nth(0).getByRole('checkbox').click({ modifiers: ['Alt'] });
  await expect(rows.nth(0)).toHaveClass(/wont-do/);
  await expect(rows.nth(0).getByRole('checkbox')).not.toBeChecked();
  await rows.nth(0).getByRole('checkbox').click();
  await expect(rows.nth(0)).not.toHaveClass(/wont-do/);
  await expect(rows.nth(0).getByRole('checkbox')).not.toBeChecked();
  // Tick first item back for the remaining count assertions.
  await rows.nth(0).getByRole('checkbox').click();
  await expect(card.locator('.title-count')).toHaveText('1/2');

  // Tick third item -> 2/2 (all-done reached despite Won't do item!).
  await rows.nth(2).getByRole('checkbox').click();
  await expect(card.locator('.title-count')).toHaveText('2/2');
  await expect(card.locator('.title-count')).toHaveClass(/all-done/);

  // Persists across reload (v8 saved workspace).
  await page.waitForTimeout(300);
  await page.reload();
  await fontsLoaded(page);
  const reloadedCard = page.locator('.card[data-kind="todo"]').first();
  await expect(reloadedCard.locator('[data-item-id]').nth(1)).toHaveClass(/wont-do/);
  await expect(reloadedCard.locator('.title-count')).toHaveText('2/2');

  // Ctrl+Alt+Enter reopens the Won't do item; Undo puts Won't do back.
  await reloadedCard.locator('[data-item-id]').nth(1).getByLabel('Item text').focus();
  await page.keyboard.press('Control+Alt+Enter');
  await expect(reloadedCard.locator('[data-item-id]').nth(1)).not.toHaveClass(/wont-do/);
  await page.keyboard.press('Control+z');
  await expect(reloadedCard.locator('[data-item-id]').nth(1)).toHaveClass(/wont-do/);

  // Clean up sweeps both ticked and Won't do items into Completed; unticking restores as open.
  await page.keyboard.press('Control+Shift+C');
  await expect(reloadedCard.locator('[data-item-id]')).toHaveCount(1);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Completed', exact: true }).click();
  const comp = page.getByRole('complementary', { name: 'Completed' });
  await expect(comp).toContainText('Won’t do');
  await comp.locator('[data-entry-id]').filter({ hasText: 'Old scope' }).getByRole('checkbox').click();
  await expect(reloadedCard.locator('[data-item-id]').filter({ hasText: 'Old scope' })).not.toHaveClass(/wont-do/);
});

test('#08 Quiet Note under bullet: Alt+Enter opens note, Ctrl+F finds it, Escape returns to item, persists across reload', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.type('Book dentist');

  // Alt+Enter opens quiet note below bullet (Shift+Enter remains untouched for item newlines).
  await page.keyboard.press('Alt+Enter');
  const noteBox = page.getByLabel('Item note');
  await expect(noteBox).toBeFocused();
  await page.keyboard.type('Ask for Dr. Rivera on Tuesday');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Item text').first()).toBeFocused();

  // Ctrl+F finds text inside the quiet note.
  await page.keyboard.press('Control+f');
  await page.getByRole('searchbox').fill('Rivera');
  await expect(page.locator('.find-count')).toContainText('1 of 1');
  await page.keyboard.press('Escape');

  // Persists across reload.
  await page.waitForTimeout(300);
  await page.reload();
  await fontsLoaded(page);
  const reloadedNote = page.getByLabel('Item note');
  await expect(reloadedNote).toHaveValue('Ask for Dr. Rivera on Tuesday');

  // Review M3 & M4: clearing an existing note keeps the box mounted & focused mid-edit, and Ctrl+Z inside it doesn't jump to the bullet.
  await reloadedNote.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(reloadedNote).toBeVisible();
  await expect(reloadedNote).toBeFocused();
  await page.keyboard.type('Updated note');
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Item text').first()).not.toBeFocused();
});

test('#01 Named Camera Scenes: save views, pan away, jump and step between scenes, rename, delete, undo, and persist across reload', async ({ page }) => {
  // Put one note on the board so the empty-board template tiles don't sit under the drag spot.
  await add(page, 'Note');
  await page.keyboard.type('Home anchor');
  await clickEmpty(page);

  const scenesBtn = page.getByRole('button', { name: /^Scenes/ });
  await scenesBtn.click();
  const pop = page.getByRole('dialog', { name: 'Camera scenes' });
  await expect(pop).toBeVisible();

  await pop.getByLabel('Scene name').fill('Start');
  await pop.getByRole('button', { name: 'Save view' }).click();
  await expect(pop.getByRole('button', { name: 'Start', exact: true })).toBeVisible();

  // Close popover, then pan empty canvas far away and save a second scene.
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  const canvas = page.getByTestId('canvas');
  const startPanX = Number(await canvas.getAttribute('data-pan-x'));
  await page.mouse.move(950, 220);
  await page.mouse.down();
  await page.mouse.move(550, 120, { steps: 8 });
  await page.mouse.up();
  const movedPanX = Number(await canvas.getAttribute('data-pan-x'));
  expect(Math.abs(movedPanX - startPanX)).toBeGreaterThan(150);

  await scenesBtn.click();
  await pop.getByLabel('Scene name').fill('Far zone');
  await pop.getByRole('button', { name: 'Save view' }).click();
  await expect(pop.getByRole('button', { name: 'Far zone', exact: true })).toBeVisible();

  // Jump back to "Start" -> camera restores near startPanX.
  await pop.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(async () => Math.abs(Number(await canvas.getAttribute('data-pan-x')) - startPanX)).toBeLessThan(8);

  // Step arrows appear with 2+ scenes and step to "Far zone".
  await page.getByRole('button', { name: 'Next scene' }).click();
  await expect.poll(async () => Math.abs(Number(await canvas.getAttribute('data-pan-x')) - movedPanX)).toBeLessThan(8);

  // Review L5: Escape while renaming cancels only the rename and keeps the Scenes popover open.
  await pop.getByRole('button', { name: 'Rename scene Start' }).click();
  const renameBox = pop.getByRole('textbox', { name: 'Rename scene' });
  await renameBox.fill('Temporary');
  await page.keyboard.press('Escape');
  await expect(pop).toBeVisible();
  await expect(pop.getByRole('button', { name: 'Start', exact: true })).toBeVisible();

  // Rename, delete + Undo, and verify persistence across reload.
  await pop.getByRole('button', { name: 'Rename scene Start' }).click();
  await pop.getByRole('textbox', { name: 'Rename scene' }).fill('Hero overview');
  await pop.getByRole('textbox', { name: 'Rename scene' }).press('Enter');
  await expect(pop.getByRole('button', { name: 'Hero overview', exact: true })).toBeVisible();

  // Review H1: opening the left Checklist panel keeps the Scenes pill fully inside the viewport.
  await page.keyboard.press('Escape');
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  const pillBox = (await scenesBtn.boundingBox())!;
  expect(pillBox.x).toBeGreaterThanOrEqual(0);
  expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(1280);
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  await scenesBtn.click();

  await pop.getByRole('button', { name: 'Delete scene Far zone' }).click();
  await expect(pop.getByRole('button', { name: 'Far zone', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await scenesBtn.click();
  await expect(pop.getByRole('button', { name: 'Far zone', exact: true })).toBeVisible();

  await page.waitForTimeout(300);
  await page.reload();
  await fontsLoaded(page);
  await page.getByRole('button', { name: /^Scenes/ }).click();
  await expect(page.getByRole('dialog', { name: 'Camera scenes' }).getByRole('button', { name: 'Hero overview', exact: true })).toBeVisible();
});

test('#07b Weight Goal + mini-milestones + lossless kg | lbs toggle (and 44px phone targets)', async ({ page }) => {
  await page.locator('.corner-controls').getByRole('button', { name: 'Habits', exact: true }).click();
  const habits = page.getByRole('complementary', { name: 'Habits' });
  const weight = habits.getByRole('region', { name: 'Weight' });

  // Switch to lbs and log 100.2 lbs -> verify exact lossless 100.2 lbs after save & reload!
  await weight.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'lbs' }).click();
  await weight.getByLabel('Weight in lbs').fill('100.2');
  await weight.getByRole('button', { name: 'Save weight' }).click();
  await expect(weight.locator('.weight-num')).toHaveText('100.2 lbs');

  // Set synced weight goal (start 100.2 -> target 90.2 lbs) and verify progress bar + 4 milestone pips.
  await weight.getByRole('button', { name: 'Set goal' }).click();
  await weight.getByLabel('Target weight in lbs').fill('90.2');
  await weight.getByRole('button', { name: 'Save goal' }).click();
  await expect(weight.locator('.weight-goal')).toContainText('Goal 90.2 lbs');
  await expect(weight.locator('.weight-milestone')).toHaveCount(4);

  // Review M5: Ctrl+Z in the Weight goal form undoes typing (never saved weigh-ins) and Escape restores focus to Edit goal.
  await weight.getByRole('button', { name: 'Edit goal' }).click();
  const goalInput = weight.getByLabel('Target weight in lbs');
  await goalInput.fill('85.0');
  await page.keyboard.press('Control+z');
  await expect(weight.locator('.weight-num')).toHaveText('100.2 lbs');
  await page.keyboard.press('Escape');
  await expect(weight.getByRole('button', { name: 'Edit goal' })).toBeFocused();

  // Switch unit back to kg: Undo note stays visible (not cleared by unit switch!) and values convert cleanly.
  await expect(weight.locator('.weight-undo')).toBeVisible();
  await weight.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'kg' }).click();
  await expect(weight.locator('.weight-undo')).toBeVisible();
  await expect(weight.locator('.weight-goal')).toContainText('kg');

  // Reload keeps synced goal and unit preference.
  await weight.getByRole('group', { name: 'Weight unit' }).getByRole('button', { name: 'lbs' }).click();
  await page.waitForTimeout(300);
  await page.reload();
  await fontsLoaded(page);
  await page.locator('.corner-controls').getByRole('button', { name: 'Habits', exact: true }).click();
  await expect(weight.locator('.weight-num')).toHaveText('100.2 lbs');
  await expect(weight.locator('.weight-goal')).toContainText('Goal 90.2 lbs');
});

test.describe('phone 44px touch targets for v8 controls', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('Weight unit switch, Set goal button, and Scenes pill/steppers/actions all meet 44px touch targets on phones', async ({ page }) => {
    const scenesBtn = page.getByRole('button', { name: /^Scenes/ });
    expect((await scenesBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await scenesBtn.tap();
    const pop = page.getByRole('dialog', { name: 'Camera scenes' });
    await pop.getByLabel('Scene name').fill('One');
    await pop.getByRole('button', { name: 'Save view' }).tap();
    await pop.getByLabel('Scene name').fill('Two');
    await pop.getByRole('button', { name: 'Save view' }).tap();
    const renameBtn = (await pop.getByRole('button', { name: 'Rename scene One' }).boundingBox())!;
    expect(renameBtn.width).toBeGreaterThanOrEqual(44);
    expect(renameBtn.height).toBeGreaterThanOrEqual(44);
    const nextBtn = (await page.getByRole('button', { name: 'Next scene' }).boundingBox())!;
    expect(nextBtn.width).toBeGreaterThanOrEqual(44);
    expect(nextBtn.height).toBeGreaterThanOrEqual(44);
    await scenesBtn.tap();

    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog', { name: 'More' }).locator('.phone-tiles').getByRole('button', { name: 'Habits', exact: true }).tap();
    const weight = page.getByRole('complementary', { name: 'Habits' }).getByRole('region', { name: 'Weight' });
    expect((await weight.getByRole('button', { name: 'kg' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await weight.getByRole('button', { name: 'lbs' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await weight.getByRole('button', { name: 'Set goal' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});
