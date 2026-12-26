import { expect, test, type Page } from '@playwright/test';
import { freshBoardEachTest, toggleCompleted } from './helpers';

// Ticked items stay in place (owner request, 2026-10-23, job 200): a ticked item is struck through and
// faded where it is, with no Completed section in the list and no Uncheck all. The list's Clean up sits
// in the card's title row while something in it is ticked, and sends the ticked items to the Completed panel.

freshBoardEachTest();

type Item = [text: string, ticked: boolean, subItems?: Item[]];
let n = 0;
const make = ([text, done, subItems = []]: Item): object => ({ id: `i${n++}`, text, done, children: subItems.map(make) });

/** One list with these items (true = ticked), saved the way an older version saved it. */
async function seed(page: Page, items: Item[], completedOpen = true) {
  await page.evaluate(
    ({ items, completedOpen }) => {
      const board = {
        name: 'T',
        snap: true,
        cards: {
          t1: {
            id: 't1', kind: 'todo', color: null, collapsed: false, h: null, x: 100, y: 100, w: 260, title: 'Groceries', completedOpen,
            items,
          },
        },
        columns: {},
        order: ['t1'],
      };
      localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board }));
    },
    { items: items.map(make), completedOpen },
  );
  await page.reload();
}

const list = (page: Page) => page.locator('[data-card-id="t1"]');
const texts = (page: Page) => list(page).getByLabel('Item text').evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value));
const row = (page: Page, text: string) => list(page).locator('[data-item-id]').filter({ has: page.locator(`textarea:text-is("${text}")`) });
const cleanUp = (page: Page) => list(page).locator('.list-foot').getByRole('button', { name: 'Clean up', exact: true });

test('ticking an item in the middle leaves it where it is, struck through and faded', async ({ page }) => {
  await seed(page, [['Milk', false], ['Bread', false], ['Eggs', false]]);
  await row(page, 'Bread').getByLabel('Done').click();
  await expect(row(page, 'Bread').getByLabel('Done')).toBeChecked();
  expect(await texts(page)).toEqual(['Milk', 'Bread', 'Eggs']);
  const bread = row(page, 'Bread').getByLabel('Item text');
  await expect(bread).toHaveCSS('text-decoration-line', 'line-through');
  const fade = (name: string) => row(page, name).getByLabel('Item text').evaluate((el) => parseFloat(getComputedStyle(el.parentElement!).opacity));
  expect(await fade('Bread')).toBeLessThan(1);
  expect(await fade('Milk')).toBe(1);
  await expect(list(page).locator('.completed')).toHaveCount(0);
  await expect(list(page).getByRole('button', { name: 'Uncheck all' })).toHaveCount(0);
  // Unticking leaves it in place too.
  await row(page, 'Bread').getByLabel('Done').click();
  expect(await texts(page)).toEqual(['Milk', 'Bread', 'Eggs']);
});

test('a list shows Clean up only while something is ticked; it sends the ticked items to the Completed panel', async ({ page }) => {
  await seed(page, [['Milk', false], ['Bread', false], ['Eggs', false]]);
  await expect(cleanUp(page)).toHaveCount(0);
  await row(page, 'Bread').getByLabel('Done').click();
  await expect(cleanUp(page)).toBeVisible();
  // Under the last item.
  const cu = (await cleanUp(page).boundingBox())!;
  const last = (await list(page).locator('[data-item-id]').last().boundingBox())!;
  expect(cu.y).toBeGreaterThanOrEqual(last.y + last.height - 1);
  await cleanUp(page).click();
  expect(await texts(page)).toEqual(['Milk', 'Eggs']);
  await expect(cleanUp(page)).toHaveCount(0);
  await toggleCompleted(page);
  await expect(page.getByRole('complementary', { name: 'Completed' }).getByText('Bread')).toBeVisible();
  // One undo step brings it back, ticked, where it was.
  await page.keyboard.press('Control+z');
  expect(await texts(page)).toEqual(['Milk', 'Bread', 'Eggs']);
  await expect(row(page, 'Bread').getByLabel('Done')).toBeChecked();
});

// Owner request (2026-12-26): "if there is a single child checklist item that isn't complete, and everything else in there is, clean up shouldn't get rid of it".
test('Clean up keeps the one sub-item that is not ticked, under its parent; they go once it is ticked too', async ({ page }) => {
  await seed(page, [['Milk', true], ['Trip', false, [['Pack', true], ['Book hotel', false], ['Buy tickets', true]]]]);
  const tick = (text: string) => row(page, text).getByRole('checkbox');
  await tick('Trip').click(); // its own box: its sub-items keep theirs as they are
  await expect(tick('Book hotel')).not.toBeChecked();
  await cleanUp(page).click();
  expect(await texts(page)).toEqual(['Trip', 'Book hotel']);
  await expect(tick('Trip')).toBeChecked();
  await expect(tick('Book hotel')).not.toBeChecked();
  await expect(cleanUp(page)).toHaveCount(0); // nothing left for it to move
  await tick('Book hotel').click();
  await cleanUp(page).click();
  expect(await texts(page)).toEqual(['']);
  await toggleCompleted(page);
  await expect(page.getByRole('complementary', { name: 'Completed' }).locator('.completed-text')).toHaveText(['Milk', 'Pack', 'Buy tickets', 'Trip', 'Book hotel']);
});

test('a board saved with a closed Completed section still loads, its ticked items shown in place', async ({ page }) => {
  await seed(page, [['Milk', false], ['Eggs', true], ['Tea', true]], false);
  expect(await texts(page)).toEqual(['Milk', 'Eggs', 'Tea']);
  await expect(row(page, 'Eggs').getByLabel('Done')).toBeChecked();
  await expect(cleanUp(page)).toBeVisible();
});
