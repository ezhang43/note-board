import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, clickEmpty, freshBoardEachTest } from './helpers';

// Ctrl+Shift+Enter in a checklist item (owner request, 2026-12-05, job 386): ticks the item's whole group
// (its top-level item and every sub-item under it); again, with all ticked, unticks them all. On a board's
// checklist card and in the Checklist panel. Ctrl+Enter alone still ticks one item.

freshBoardEachTest();

const items = (l: Locator) => l.getByLabel('Item text');
const texts = (l: Locator) => items(l).evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
const ticked = (l: Locator) => l.getByRole('checkbox', { checked: true }).evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLTextAreaElement | null)?.value ?? null);

/** Types a, a1 (nested), a1x (nested twice), a2 (nested once), b. */
async function typeList(page: Page) {
  const rows: [string, number][] = [['a', 0], ['a1', 1], ['a1x', 2], ['a2', 1], ['b', 0]];
  let depth = 0;
  for (const [i, [t, d]] of rows.entries()) {
    if (i) await page.keyboard.press('Enter');
    while (depth < d) {
      await page.keyboard.press('Tab');
      depth++;
    }
    while (depth > d) {
      await page.keyboard.press('Shift+Tab');
      depth--;
    }
    await page.keyboard.type(t);
  }
}

async function boardList(page: Page) {
  await clickEmpty(page);
  await add(page, 'Checklist', { stayInTitle: true });
  const list = page.locator(`[data-card-id="${await page.locator('.card.selected').getAttribute('data-card-id')}"]`);
  await page.keyboard.type('Today');
  await page.keyboard.press('Enter');
  await typeList(page);
  return list;
}

async function panelList(page: Page) {
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Checklist', exact: true });
  await expect(panel).toBeVisible();
  await typeList(page);
  return panel;
}

for (const where of ['a board card', 'the Checklist panel'] as const) {
  test(`Ctrl+Shift+Enter ticks the whole group on ${where}, again unticks it, and Ctrl+Enter still ticks one`, async ({ page }) => {
    const list = where === 'a board card' ? await boardList(page) : await panelList(page);
    expect(await texts(list)).toEqual(['a', 'a1', 'a1x', 'a2', 'b']);

    // From a deep sub-item: the whole group ticks, the other group does not, nothing moves, the cursor stays.
    await items(list).nth(2).click();
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => ticked(list)).toEqual(['Done: a', 'Done: a1', 'Done: a1x', 'Done: a2']);
    expect(await texts(list)).toEqual(['a', 'a1', 'a1x', 'a2', 'b']);
    expect(await focused(page)).toBe('a1x');
    await expect(page.getByTestId('announcer')).toHaveText('Ticked: 4 items');

    // Again: all untick.
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => ticked(list)).toEqual([]);
    await expect(page.getByTestId('announcer')).toHaveText('Unticked: 4 items');

    // Plain Ctrl+Enter still ticks only the one item.
    await items(list).nth(3).click();
    await page.keyboard.press('Control+Enter');
    await expect.poll(() => ticked(list)).toEqual(['Done: a2']);

    // Some ticked: Ctrl+Shift+Enter from the top-level item ticks the rest.
    await items(list).nth(0).click();
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => ticked(list)).toEqual(['Done: a', 'Done: a1', 'Done: a1x', 'Done: a2']);

    // One undo step brings the earlier state back.
    await page.keyboard.press('Control+z');
    await expect.poll(() => ticked(list)).toEqual(['Done: a2']);

    // A lone item with no sub-items is just ticked.
    await items(list).nth(4).click();
    await page.keyboard.press('Control+Shift+Enter');
    await expect.poll(() => ticked(list)).toEqual(['Done: a2', 'Done: b']);
  });
}

test('the shortcuts list shows Ctrl+Shift+Enter', async ({ page }) => {
  await clickEmpty(page);
  await page.keyboard.press('?');
  await expect(page.getByText('Tick the item and everything in its group')).toBeVisible();
});
