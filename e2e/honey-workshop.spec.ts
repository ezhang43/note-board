import { expect, test, type Page } from '@playwright/test';
import { add, clickEmpty, columns, freshBoardEachTest, more } from './helpers';

// How the app is laid out since the "Honey Workshop" look (owner decision, 2026-10-16): Snap / Collapse all /
// Same width / Clean up in an Arrange menu, labelled panel buttons at the bottom right, plain white cards whose
// controls show on pointing. Its colors and type gave way to "Honey Block" (2026-12-26, honey-block.spec.ts).

freshBoardEachTest();

const toolbar = (page: Page) => page.locator('header.toolbar');
/** A title on a strong color: the ink, darkened by a third (tokens.css: --title-ink). */
const TITLE_INK = 'color(srgb 0.150118 0.0983529 0.0517647)';

test('the toolbar adds Note, Checklist and Container; the arrange buttons live in the Arrange menu', async ({ page }) => {
  const bar = toolbar(page);
  await expect(bar.getByRole('button', { name: 'Note', exact: true })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Checklist', exact: true })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'New container', exact: true })).toHaveText('Container');
  for (const name of ['Snap to grid', 'Collapse all', 'Same width', 'Clean up']) await expect(bar.getByRole('button', { name, exact: true })).toHaveCount(0);

  const arrange = bar.getByRole('button', { name: 'Arrange', exact: true });
  await expect(arrange).toHaveAttribute('aria-expanded', 'false');
  await arrange.click();
  await expect(arrange).toHaveAttribute('aria-expanded', 'true');
  const menu = page.getByRole('group', { name: 'Arrange' });
  for (const name of ['Snap to grid', 'Collapse all', 'Same width', 'Clean up']) await expect(menu.getByRole('button', { name, exact: true })).toBeVisible();

  // Snap to grid still switches on and off, and the menu stays open to show it.
  const snap = menu.getByRole('button', { name: 'Snap to grid' });
  await expect(snap).toHaveAttribute('aria-pressed', 'true');
  await snap.click();
  await expect(snap).toHaveAttribute('aria-pressed', 'false');
  await expect(menu).toBeVisible();

  // A click on the board closes it.
  await clickEmpty(page);
  await expect(menu).toHaveCount(0);
});

test('Escape closes the Arrange and File menus and puts focus back on their button', async ({ page }) => {
  const bar = toolbar(page);
  for (const [name, inside] of [['Arrange', 'Snap to grid'], ['File', 'Download backup']] as const) {
    if (name === 'File') await more(page); // File is a row in ⋯
    const toggle = bar.getByRole('button', { name, exact: true });
    await toggle.click();
    await bar.getByRole(name === 'File' ? 'menuitem' : 'button', { name: inside, exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
  }
});

test('a button in the Arrange menu lights up when pointed at', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'New container');
  await toolbar(page).getByRole('button', { name: 'Arrange', exact: true }).click();
  const menu = page.getByRole('group', { name: 'Arrange' });
  const collapseAll = menu.getByRole('button', { name: 'Collapse all', exact: true });
  const before = await collapseAll.evaluate((el) => getComputedStyle(el).backgroundColor);
  await collapseAll.hover();
  await expect.poll(() => collapseAll.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(before);
});

test('a list shows Clean up under its items only while something in it is ticked (job 200); there is no Uncheck all', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.type('Pack');
  const list = page.locator('.card.selected');
  const clean = list.locator('.list-foot').getByRole('button', { name: 'Clean up' });
  await expect(clean).toHaveCount(0);
  await list.getByRole('checkbox').first().check();
  await expect(clean).toBeVisible();
  await expect(list.getByRole('button', { name: 'Uncheck all' })).toHaveCount(0);
  await expect(list.getByRole('button', { name: 'Completed' })).toHaveCount(0);
  await list.getByRole('checkbox').first().uncheck();
  await expect(clean).toHaveCount(0);
});

test("a card's and a container's buttons show only while pointing at it, or while it is selected", async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Note');
  await clickEmpty(page);
  const note = page.locator('[data-kind="note"]');
  const trash = note.getByRole('button', { name: 'Delete card' });
  const collapse = note.getByRole('button', { name: 'Collapse card' });
  await page.mouse.move(5, 500);
  await expect(trash).toHaveCSS('opacity', '0');
  await expect(collapse).toHaveCSS('opacity', '0');

  await note.hover();
  await expect(trash).toHaveCSS('opacity', '1');
  await expect(collapse).toHaveCSS('opacity', '1');

  await note.locator('.card-header').click();
  await page.mouse.move(5, 500);
  await expect(note).toHaveClass(/selected/);
  await expect(trash).toHaveCSS('opacity', '1');

  await clickEmpty(page);
  await add(page, 'New container');
  await clickEmpty(page);
  const col = columns(page).first();
  const colTrash = col.getByRole('button', { name: 'Delete container and its cards' });
  await page.mouse.move(5, 500);
  await expect(colTrash).toHaveCSS('opacity', '0');
  await col.hover();
  await expect(colTrash).toHaveCSS('opacity', '1');
});

test('cards have no title band: white with a bold title, and Color colors the header', async ({ page }) => {
  await clickEmpty(page);
  await add(page, 'Checklist', { stayInTitle: true });
  await page.keyboard.type('Trip');
  const list = page.locator('.card.selected');
  const header = list.locator('.card-header');
  const title = list.getByLabel('List title');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(title).toHaveCSS('font-weight', '700');

  await toolbar(page).getByRole('button', { name: 'Color of selected cards and containers' }).click();
  await page.getByRole('group', { name: 'Colors' }).getByRole('button', { name: 'Tomato' }).click();
  // The full color (Honey Block, 2026-12-26; it was a 60% tint), with a title a little darker than the usual ink, to read there; the card itself stays paper.
  await expect(header).toHaveCSS('background-color', 'rgb(255, 140, 120)');
  await expect(title).toHaveCSS('color', TITLE_INK);
  await expect(list).toHaveCSS('background-color', 'rgb(255, 251, 241)');
});

test('the panel buttons at the bottom right are labelled (Completed, Version history, the ? and the coffee cup are in ⋯ More now); text size and zoom stay', async ({ page }) => {
  const dock = page.locator('.corner-controls');
  for (const [name, text] of [
    ['Search', 'Search'],
    ['Focus timer', 'Timer'],
    ['Journal', 'Journal'],
  ])
    await expect(dock.getByRole('button', { name, exact: true })).toHaveText(text);
  await expect(dock.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  await expect(dock.getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(0);
  await expect(dock.getByRole('group', { name: 'Zoom' })).toBeVisible();
  await expect(dock.getByRole('group', { name: 'Text size' })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  // Job 113: on a phone the buttons show on the selected card only (there is no pointer to hover with).
  test("a card's buttons are shown while it is selected, and hidden once it is not", async ({ page }) => {
    await page.getByRole('button', { name: 'Add' }).tap();
    await page.getByRole('menuitem', { name: 'Note' }).tap();
    const note = page.locator('[data-kind="note"]');
    await expect(note.getByRole('button', { name: 'Delete card' })).toHaveCSS('opacity', '1');
    await clickEmpty(page);
    await expect(note.locator('button[aria-label="Delete card"]')).toBeHidden();
  });
});
