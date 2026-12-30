import { expect, test, type Page } from '@playwright/test';
import { add, box, cards, emptySpot, freshBoardEachTest, looseCards } from './helpers';

freshBoardEachTest();

const notes = (page: Page) => page.locator('[data-kind="note"]');

async function pastePlain(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

test('double-clicking empty desktop canvas creates a focused note at the cursor, and Undo removes it', async ({ page }) => {
  // Click in empty dotted space to the left of the empty-board template card.
  await page.mouse.dblclick(60, 140);
  await expect(notes(page)).toHaveCount(1);
  await page.keyboard.type('Instant thought');
  await expect(notes(page).first().locator('textarea')).toHaveValue('Instant thought');

  // Double-clicking on another empty spot spawns a second note near where you clicked.
  const spot = await emptySpot(page);
  await page.mouse.dblclick(spot.x, spot.y);
  await expect(notes(page)).toHaveCount(2);
  const second = await box(looseCards(page).nth(1));
  expect(Math.abs(second.x + second.width / 2 - spot.x)).toBeLessThan(120);
  expect(Math.abs(second.y + second.height / 2 - spot.y)).toBeLessThan(120);

  // Undo removes the second note cleanly.
  await page.keyboard.press('Control+z');
  await expect(notes(page)).toHaveCount(1);
});

test('double-clicking on an existing card does not spawn another note', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('Keep only one');
  await page.keyboard.press('Escape');
  const r = await box(notes(page).first());
  await page.mouse.dblclick(r.x + 24, r.y + 12);
  await expect(notes(page)).toHaveCount(1);
});

test('pasting multi-line text drops 1 note with a Split pill; clicking Split creates N cards in 1 undo step', async ({ page }) => {
  await pastePlain(page, '- Book airport train\n- Download offline map\n- Pack EU adapter');
  await expect(notes(page)).toHaveCount(1);
  const splitBtn = page.getByRole('button', { name: 'Split into 3 cards' });
  await expect(splitBtn).toBeVisible();

  await splitBtn.click();
  await expect(splitBtn).toHaveCount(0);
  await expect(notes(page)).toHaveCount(3);
  await expect(notes(page).nth(0).locator('textarea')).toHaveValue('Book airport train');
  await expect(notes(page).nth(1).locator('textarea')).toHaveValue('Download offline map');
  await expect(notes(page).nth(2).locator('textarea')).toHaveValue('Pack EU adapter');

  // One Ctrl+Z restores the original single pasted note; a second removes the paste.
  await page.keyboard.press('Control+z');
  await expect(notes(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(cards(page)).toHaveCount(0);
});

test('pasting single-line plain text creates 1 note without showing a Split pill', async ({ page }) => {
  await pastePlain(page, 'Single thought');
  await expect(notes(page)).toHaveCount(1);
  await expect(notes(page).first().locator('textarea')).toHaveValue('Single thought');
  await expect(page.getByRole('button', { name: /Split into/ })).toHaveCount(0);
});

test('editing the board dismisses a stale Split pill', async ({ page }) => {
  await pastePlain(page, 'Line one\nLine two');
  await expect(page.getByRole('button', { name: 'Split into 2 cards' })).toBeVisible();
  await add(page, 'Note');
  await expect(page.getByRole('button', { name: /Split into/ })).toHaveCount(0);
});

test('double-clicking a card delete button deletes the card without spawning a stray note on click 2', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('Keep me');
  await page.keyboard.press('Escape');
  await add(page, 'Note');
  await page.keyboard.type('Remove me');
  await page.keyboard.press('Escape');
  const trash = notes(page).nth(1).getByRole('button', { name: /Delete/ });
  const r = await box(trash);
  await page.mouse.dblclick(r.x + r.width / 2, r.y + r.height / 2);
  await expect(notes(page)).toHaveCount(1);
});
