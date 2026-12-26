import { expect, test, type Locator } from '@playwright/test';
import { add, freshBoardEachTest, looseCards } from './helpers';

// Hover rules were once written inside their own parent rule, which matches nothing, so buttons did not react
// on a computer. These tests point at a few real buttons and check that the look really changes.

freshBoardEachTest();

const style = (el: Locator, prop: 'filter' | 'backgroundColor') => el.evaluate((e, p) => getComputedStyle(e)[p as 'filter'], prop);

test('toolbar buttons take a tint under the pointer, in the Add group and out of it', async ({ page }) => {
  for (const name of ['Note', 'Arrange']) {
    const button = page.locator('header.toolbar').getByRole('button', { name, exact: true });
    await page.mouse.move(700, 600);
    const idle = await style(button, 'backgroundColor');
    await button.hover();
    await expect.poll(() => style(button, 'backgroundColor'), name).not.toBe(idle);
  }
});

test('zoom buttons and a card button get a tint under the pointer', async ({ page }) => {
  const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true });
  const before = await style(zoomIn, 'backgroundColor');
  await zoomIn.hover();
  await expect.poll(() => style(zoomIn, 'backgroundColor')).not.toBe(before);

  await add(page, 'Note');
  const collapse = looseCards(page).first().locator('.card-header > .icon-button').first();
  await page.mouse.move(0, 0);
  const idle = await style(collapse, 'backgroundColor');
  await collapse.hover();
  await expect.poll(() => style(collapse, 'backgroundColor')).not.toBe(idle);
});
