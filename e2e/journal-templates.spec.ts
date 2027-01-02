import { expect, test, type Page } from '@playwright/test';
import { freshBoardEachTest } from './helpers';

// Journal templates (owner request, 2027-01-02): "+ Template" under today's page puts one in with one press, and
// the person's own are written in a sheet above the page. They are notes on the hidden Journal board.

freshBoardEachTest();

const panel = (page: Page) => page.getByRole('complementary', { name: 'Journal' });
const today = (page: Page) => panel(page).getByRole('textbox', { name: /^Journal, / }).first();
const button = (page: Page) => panel(page).getByRole('button', { name: 'Template', exact: true });
const menu = (page: Page) => panel(page).getByRole('group', { name: 'Templates' });
const row = (page: Page, name: string) => menu(page).getByRole('button', { name, exact: true });
const sheet = (page: Page) => panel(page).getByRole('region', { name: 'Template' });
const nameField = (page: Page) => sheet(page).getByRole('textbox', { name: 'Template name' });
const openJournal = async (page: Page) => {
  const desktop = page.locator('.corner-controls').getByRole('button', { name: 'Journal', exact: true });
  if (await desktop.isVisible()) return desktop.click();
  await page.locator('header.toolbar.phone').getByRole('button', { name: 'Journal', exact: true }).tap();
};
const lines = (page: Page) => today(page).evaluate((el) => [...el.children].map((d) => `${(d as HTMLElement).dataset.marker ?? ''}${d.textContent}`));
/** Makes "Meeting" from today's page, which says "agenda" in bold, and leaves today's page empty. */
async function makeMeeting(page: Page) {
  await page.keyboard.press('Control+b');
  await page.keyboard.type('agenda');
  await button(page).click();
  await row(page, 'Save this page as a template').click();
  await page.keyboard.type('Meeting');
  await page.keyboard.press('Enter');
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(today(page)).toHaveText('');
}

test('a template fills today’s empty page in one press, the cursor on the first line to write, and one Ctrl+Z takes it out', async ({ page }) => {
  await openJournal(page);
  await button(page).click();
  await row(page, 'Morning check-in').click();
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.type('rested');
  expect(await lines(page)).toEqual(['How am I this morning?', 'rested', '', 'Top 3 for today', '1.', '', 'One thing to look forward to', '']);
  await page.keyboard.press('Control+z'); // the typing
  await page.keyboard.press('Control+z'); // the template
  await expect(today(page)).toHaveText('');
});

test('on a page with words, a template goes under them', async ({ page }) => {
  await openJournal(page);
  await page.keyboard.type('slow start');
  await button(page).click();
  await row(page, 'Weekly review').click();
  await page.keyboard.type('shipped it');
  expect((await lines(page)).slice(0, 4)).toEqual(['slow start', '', 'What went well this week', '•shipped it']);
});

test('a page saved as a template can be named, used with its looks, changed and deleted, and is there after a reload', async ({ page }) => {
  await openJournal(page);
  await makeMeeting(page);
  await expect(panel(page).getByRole('button', { name: /Rename/ })).toHaveCount(1); // not among the general notes
  await button(page).click();
  await row(page, 'Meeting').click();
  await expect(today(page).locator('[data-b]')).toHaveText('agenda');
  // Changing it: the pencil opens its sheet, and today's page keeps what it has.
  await button(page).click();
  await menu(page).getByRole('button', { name: 'Edit “Meeting”' }).click();
  const text = sheet(page).getByRole('textbox', { name: 'Template, Meeting' });
  await expect(text).toBeFocused();
  await page.keyboard.type(' and notes');
  await expect(text).toHaveText('agenda and notes');
  await expect(today(page)).toHaveText('agenda');
  await nameField(page).fill('Work meeting');
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.reload();
  await openJournal(page);
  await button(page).click();
  await expect(row(page, 'Work meeting')).toBeVisible();
  await menu(page).getByRole('button', { name: 'Edit “Work meeting”' }).click();
  await expect(sheet(page)).toContainText('agenda and notes');
  await sheet(page).getByRole('button', { name: 'Delete “Work meeting”' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId('announcer')).toHaveText('Deleted 1 template');
  await page.keyboard.press('Control+z');
  await button(page).click();
  await expect(row(page, 'Work meeting')).toBeVisible();
  // The Journal board they are on stays out of the Boards menu.
  await page.keyboard.press('Escape');
  await expect(button(page)).toBeFocused();
  await expect(panel(page)).toBeVisible();
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /^Journal/ })).toHaveCount(0);
});

test('a new template starts empty, with its name selected; Escape in the name keeps the old one', async ({ page }) => {
  await openJournal(page);
  await button(page).click();
  await row(page, 'New template').click();
  await expect(nameField(page)).toBeFocused();
  expect(await page.evaluate(() => document.getSelection()?.toString() || (document.activeElement as HTMLInputElement).value)).toBe('Untitled template');
  await page.keyboard.type('oops');
  await page.keyboard.press('Escape');
  await expect(nameField(page)).toHaveValue('Untitled template');
  await expect(panel(page)).toBeVisible();
  // Its making undone, its sheet goes.
  await page.keyboard.press('Control+z');
  await expect(sheet(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
});

test('a template is not found by the Journal’s search', async ({ page }) => {
  await openJournal(page);
  await makeMeeting(page);
  await panel(page).getByRole('button', { name: 'Search the Journal or go to a day' }).click();
  await page.keyboard.type('agenda');
  await expect(panel(page).locator('.jf-count')).toHaveText('Nothing found');
});

test('the sheet takes the keyboard only when it is asked for, never when it comes back after a search', async ({ page }) => {
  await openJournal(page);
  await makeMeeting(page);
  await button(page).click();
  await menu(page).getByRole('button', { name: 'Edit “Meeting”' }).click();
  const text = sheet(page).getByRole('textbox', { name: 'Template, Meeting' });
  await expect(text).toBeFocused();
  await panel(page).getByRole('button', { name: 'Search the Journal or go to a day' }).click();
  const search = panel(page).getByRole('searchbox', { name: 'Search the Journal' });
  await search.fill('zzz');
  await search.fill('');
  await expect(search).toBeFocused();
  // Asking for the sheet that is already open brings the keyboard back to it.
  await button(page).click();
  await menu(page).getByRole('button', { name: 'Edit “Meeting”' }).click();
  await expect(text).toBeFocused();
});

test('Done with today’s page folded keeps the keyboard in the Journal', async ({ page }) => {
  await openJournal(page);
  await makeMeeting(page);
  await button(page).click();
  await menu(page).getByRole('button', { name: 'Edit “Meeting”' }).click();
  await panel(page).locator('.journal-page .jg-day').click();
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  expect(await page.evaluate(() => !!document.activeElement?.closest('.side-panel'))).toBe(true);
});

test('a cleared name shows what the template is called, and an empty template adds nothing', async ({ page }) => {
  await openJournal(page);
  await button(page).click();
  await row(page, 'New template').click();
  await nameField(page).fill('');
  await page.keyboard.press('Enter');
  await expect(nameField(page)).toHaveValue('Untitled template');
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  await page.keyboard.type('words');
  await button(page).click();
  await row(page, 'Untitled template').click();
  expect(await lines(page)).toEqual(['words']);
});

for (const width of [390, 430]) {
  test.describe(`on a ${width}px phone`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
    test('the menu stays on the screen with its pencils', async ({ page }) => {
      await openJournal(page);
      await button(page).tap();
      await row(page, 'New template').tap();
      await sheet(page).getByRole('button', { name: 'Done' }).tap();
      await button(page).tap();
      for (const b of [row(page, 'Morning check-in'), menu(page).getByRole('button', { name: 'Edit “Untitled template”' })]) {
        const r = (await b.boundingBox())!;
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(width);
      }
    });
  });
}

test('right after New template, the Formatting bar acts on the template, not today’s page', async ({ page }) => {
  await openJournal(page);
  await page.keyboard.type('today words');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('x');
  await button(page).click();
  await row(page, 'Save this page as a template').click();
  await expect(nameField(page)).toBeFocused();
  await panel(page).getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: 'Bulleted list' }).click();
  await expect(sheet(page).locator('[data-type="bullet"]')).toHaveCount(1);
  await expect(today(page).locator('[data-type="bullet"]')).toHaveCount(0);
});

test('deleting a template leaves no text box focused (so a phone’s keyboard stays down), and the trash is well clear of Done', async ({ page }) => {
  await openJournal(page);
  await button(page).click();
  await row(page, 'New template').click();
  const trash = (await sheet(page).getByRole('button', { name: /^Delete/ }).boundingBox())!;
  const done = (await sheet(page).getByRole('button', { name: 'Done' }).boundingBox())!;
  expect(done.x - (trash.x + trash.width)).toBeGreaterThanOrEqual(20);
  await sheet(page).getByRole('button', { name: /^Delete/ }).click();
  expect(await page.evaluate(() => (document.activeElement as HTMLElement).className)).toBe('journal-panel');
  await page.keyboard.press('Control+z');
  await button(page).click();
  await expect(row(page, 'Untitled template')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test('the menu fits the screen with rows big enough to press', async ({ page }) => {
    await openJournal(page);
    await button(page).tap();
    for (const b of [row(page, 'Morning check-in'), row(page, 'New template')]) {
      const r = (await b.boundingBox())!;
      expect(Math.round(r.height)).toBeGreaterThanOrEqual(44);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.width).toBeLessThanOrEqual(360);
      await expect(b).toBeInViewport();
    }
    await row(page, 'Morning check-in').tap();
    await expect(today(page)).toContainText('Top 3 for today');
  });
});
