import { expect, test, type Page } from '@playwright/test';
import { add, cards, freshBoardEachTest } from './helpers';

// Duplicate a whole board (owner request, 2027-01-02): Boards › Duplicate this board… asks first, then
// opens a separate copy; its tick box unticks everything in the copy.

freshBoardEachTest();

const boardName = (page: Page) => page.getByLabel('Board name');
const boardsMenu = (page: Page) => page.getByRole('menu', { name: 'Boards' });
const question = (page: Page) => page.getByRole('alertdialog', { name: /^Duplicate/ });
const untick = (page: Page) => question(page).getByRole('checkbox', { name: 'Untick everything in the copy' });
const done = (page: Page) => page.locator('.card').getByRole('checkbox');

async function fromBoards(page: Page, item: string) {
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await boardsMenu(page).getByRole('menuitem', { name: item, exact: true }).click();
}

/** A board "Packing" on its own, with a list of two items, the first ticked. */
async function packing(page: Page) {
  await fromBoards(page, 'New board');
  await boardName(page).fill('Packing');
  await add(page, 'Checklist');
  await page.keyboard.type('Passport');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Socks');
  await page.keyboard.press('Escape');
  await done(page).first().click();
  await expect(done(page).first()).toBeChecked();
}

test('duplicates the open board with everything unticked; the original keeps its ticks, and both are kept after a reload', async ({ page }) => {
  await packing(page);
  await fromBoards(page, 'Duplicate this board…');
  await expect(question(page)).toContainText('Duplicate “Packing”?');
  await expect(question(page)).not.toContainText('inside it');
  await expect(untick(page)).not.toBeChecked();
  await untick(page).check();
  await question(page).getByRole('button', { name: 'Duplicate' }).click();
  await expect(boardName(page)).toHaveValue('Packing copy');
  await expect(page.locator('.notice-banner')).toContainText('You’re on the copy of “Packing”');
  await expect(done(page)).toHaveCount(2);
  for (const n of [0, 1]) await expect(done(page).nth(n)).not.toBeChecked();
  await fromBoards(page, 'Packing');
  await expect(boardName(page)).toHaveValue('Packing');
  await expect(done(page).first()).toBeChecked();
  await page.waitForTimeout(600); // the save
  await page.reload();
  await fromBoards(page, 'Packing copy');
  await expect(done(page).first()).not.toBeChecked();
});

test('left as it is, the tick box keeps the ticks; Cancel makes nothing', async ({ page }) => {
  await packing(page);
  await fromBoards(page, 'Duplicate this board…');
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(boardName(page)).toHaveValue('Packing');
  await fromBoards(page, 'Duplicate this board…');
  await question(page).getByRole('button', { name: 'Duplicate' }).click();
  await expect(boardName(page)).toHaveValue('Packing copy');
  await expect(done(page).first()).toBeChecked();
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(boardsMenu(page).getByRole('menuitem', { name: /^Packing/ })).toHaveCount(2);
});

test('the boards inside are copied too, and nothing to untick means no tick box', async ({ page }) => {
  await boardName(page).fill('Home');
  await fromBoards(page, 'New board');
  await boardName(page).fill('Trip');
  await fromBoards(page, 'Add a sub-board here');
  await page.getByRole('button', { name: 'Open board' }).click();
  await boardName(page).fill('Food');
  await add(page, 'Note');
  await page.keyboard.type('Pastel de nata');
  await page.getByRole('navigation', { name: 'Boards above this one' }).getByRole('button', { name: 'Back to Trip' }).click();
  await fromBoards(page, 'Duplicate this board…');
  await expect(question(page)).toContainText('The board inside it is copied too.');
  await expect(untick(page)).toHaveCount(0);
  await question(page).getByRole('button', { name: 'Duplicate' }).click();
  await expect(boardName(page)).toHaveValue('Trip copy');
  // A change on the copy's inner board stays off the original's.
  await page.getByRole('button', { name: 'Open board' }).click();
  await expect(boardName(page)).toHaveValue('Food');
  await expect(cards(page)).toHaveCount(1);
  await cards(page).locator('textarea').first().fill('Changed');
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await boardsMenu(page).getByRole('menuitem', { name: 'Trip', exact: true }).click();
  await page.getByRole('button', { name: 'Open board' }).click();
  await expect(cards(page).locator('textarea').first()).toHaveValue('Pastel de nata');
});

test('on a phone the question is a bottom sheet with a tick row big enough for a finger', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await boardsMenu(page).getByRole('menuitem', { name: 'New board' }).click();
  await boardName(page).fill('Packing');
  await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'Add', exact: true }).tap();
  await page.getByRole('menuitem', { name: 'Checklist' }).tap();
  await page.keyboard.type('Passport');
  await done(page).first().click();
  await fromBoards(page, 'Duplicate this board…');
  const row = question(page).locator('label', { hasText: 'Untick everything in the copy' });
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await row.click();
  await expect(untick(page)).toBeChecked();
  await question(page).getByRole('button', { name: 'Duplicate' }).click();
  await expect(boardName(page)).toHaveValue('Packing copy');
  await expect(done(page).first()).not.toBeChecked();
  await context.close();
});

test('a shared board with cleaned-up items: the question says what stays behind, and the copy isn’t shared', async ({ page }) => {
  await page.goto(`/?demo-user=Dup${Math.random().toString(36).slice(2, 8)}`);
  await packing(page);
  await page.getByRole('button', { name: 'Clean up', exact: true }).first().click();
  await expect(done(page)).toHaveCount(1);
  const share = page.locator('header.toolbar').getByRole('button', { name: 'Share', exact: true });
  const panel = page.getByRole('dialog', { name: /Share/ });
  await share.click();
  await panel.getByRole('button', { name: 'Share this board' }).click();
  await expect(panel.getByLabel('Share link')).toHaveValue(/\?join=/);
  await page.keyboard.press('Escape');
  await fromBoards(page, 'Duplicate this board…');
  await expect(question(page)).toContainText('Items you’ve already cleaned up aren’t copied. The copy is yours alone: it isn’t shared.');
  await expect(untick(page)).toHaveCount(0); // the only tick is in Completed
  await question(page).getByRole('button', { name: 'Duplicate' }).click();
  await expect(boardName(page)).toHaveValue('Packing copy');
  await expect(done(page)).toHaveCount(1);
  await share.click();
  await expect(panel.getByRole('button', { name: 'Share this board' })).toBeVisible();
});
