import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, cards, columns, freshBoardEachTest, more } from './helpers';

// Whatever Alt+arrows (or Up / Down) lands on is on screen and not under a panel (owner request, 2027-01-03).

freshBoardEachTest();

/** Drags empty board by (dx, dy) screen pixels. */
async function pan(page: Page, dx: number, dy: number) {
  const box = (await page.getByTestId('canvas').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height - 120;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

/** The board area no panel lies over. */
async function openArea(page: Page) {
  const c = (await page.getByTestId('canvas').boundingBox())!;
  let left = c.x;
  let right = c.x + c.width;
  for (const panel of await page.locator('.checklist-panel, .side-panel, .history-panel').all()) {
    const p = (await panel.boundingBox())!;
    if (p.x + p.width / 2 < c.x + c.width / 2) left = Math.max(left, p.x + p.width);
    else right = Math.min(right, p.x);
  }
  return { left, right, top: c.y, bottom: c.y + c.height };
}

async function expectInView(page: Page, el: Locator) {
  const area = await openArea(page);
  const r = (await el.boundingBox())!;
  expect(r.x).toBeGreaterThanOrEqual(area.left);
  expect(r.x + r.width).toBeLessThanOrEqual(area.right);
  expect(r.y).toBeGreaterThanOrEqual(area.top);
  expect(r.y + r.height).toBeLessThanOrEqual(area.bottom);
}

test('Alt+arrows bring the card out from under a panel on the right and on the left', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  for (const panel of ['Completed', 'Checklist'] as const) {
    if (panel === 'Completed') {
      await more(page);
      await page.getByRole('button', { name: /^Completed/ }).click();
    } else {
      await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
    }
    const area = await openArea(page);
    const card = (await cards(page).first().boundingBox())!;
    // Put the card well under the panel.
    const target = panel === 'Completed' ? area.right + 20 : area.left - card.width - 20;
    await page.locator('header.toolbar').click({ position: { x: 5, y: 5 } });
    await pan(page, target - card.x, 0);
    await page.keyboard.press('Alt+ArrowRight');
    await expectInView(page, cards(page).first());
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
});

test('Alt+arrows onto a container show the whole container, and one taller than the window shows its top', async ({ page }) => {
  await add(page, 'New container');
  await add(page, 'Note');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await pan(page, 0, -600);
  await page.keyboard.press('Alt+ArrowUp'); // the note in it, nearest the middle
  await expectInView(page, cards(page).first());
  await page.keyboard.press('Alt+ArrowUp'); // and on up to the container itself
  await expectInView(page, columns(page).first());

  await page.keyboard.press('Alt+ArrowDown');
  await page.setViewportSize({ width: 1440, height: 260 });
  await page.keyboard.press('Alt+ArrowUp');
  const area = await openArea(page);
  const r = (await columns(page).first().boundingBox())!;
  expect(r.y).toBeGreaterThanOrEqual(area.top);
  expect(r.y).toBeLessThan(area.top + 100);
});

test('Up / Down through a long list keep the item being typed in on screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 420 });
  await add(page, 'Checklist');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.type(`item ${i}`);
    await page.keyboard.press('Enter');
  }
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowUp');
  await expectInView(page, page.locator(':focus'));
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown');
  await expectInView(page, page.locator(':focus'));
});

test('Up into a card taller than the window keeps the item with the cursor on screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 420 });
  await add(page, 'New container');
  await add(page, 'Checklist');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.type(`item ${i}`);
    await page.keyboard.press('Enter');
  }
  await add(page, 'Note');
  await expect(columns(page).first().locator('[data-card-id]')).toHaveCount(2);
  await page.keyboard.press('ArrowUp');
  await expectInView(page, page.locator(':focus'));
});

test('Down with the last items highlighted and panned away brings the cursor back on screen', async ({ page }) => {
  await add(page, 'Checklist');
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+a');
  const c = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.move(c.x + c.width - 60, c.y + c.height / 2);
  await page.mouse.wheel(0, 900);
  await expect(page.getByLabel('List title')).not.toBeInViewport();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('textarea:focus')).toHaveValue('two');
  await expectInView(page, page.locator(':focus'));
});
