import { devices, expect, test, type Page } from '@playwright/test';
import { box, fontsLoaded, freshBoardEachTest } from './helpers';

// Owner report, 2027-01-03: "here it is also not possible somehow to edit the title text here ... but it should be able to"
// (a collapsed checklist showed its title as plain text).

const list = (id: string, more = {}) => ({ id, kind: 'todo', title: 'Later', items: [{ id: `${id}-1`, text: 'Milk', done: false, children: [] }], collapsed: true, x: 200, y: 200, w: 280, h: null, ...more });
const link = (id: string, more = {}) => ({ id, kind: 'link', title: 'Recipes', url: 'https://example.com', color: null, collapsed: true, x: 200, y: 320, w: 280, h: null, ...more });
const container = { id: 'c', title: 'Week', x: 600, y: 200, w: 280, h: null, color: null, collapsed: false, cardIds: ['inside'] };

async function seed(page: Page) {
  const cards = { a: list('a'), l: link('l'), inside: list('inside', { w: null }) };
  await page.evaluate((b) => localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board: b })), { name: 'T', snap: true, cards, columns: { c: container }, order: ['a', 'l', 'c'] });
  await page.reload();
  await fontsLoaded(page);
}
const card = (page: Page, id: string) => page.locator(`[data-card-id="${id}"]`);

test.describe('the title of a collapsed card', () => {
  freshBoardEachTest();

  test('can be edited where it shows, on a loose list, a list in a container and a link', async ({ page }) => {
    await seed(page);
    for (const [id, name] of [['a', 'List title'], ['inside', 'List title'], ['l', 'Link title']]) {
      const title = card(page, id).getByRole('textbox', { name });
      await title.click();
      await expect(title).toBeFocused();
      await title.fill(`New ${id}`);
      await title.press('Enter');
      await expect(title).not.toBeFocused();
      await expect(card(page, id)).toHaveClass(/collapsed/);
    }
    await page.reload();
    await expect(card(page, 'a').getByRole('textbox', { name: 'List title' })).toHaveValue('New a');
  });

  test('still drags the card', async ({ page }) => {
    await seed(page);
    const title = card(page, 'a').getByRole('textbox', { name: 'List title' });
    const t = await box(title);
    const before = await box(card(page, 'a'));
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
    await page.mouse.down();
    await page.mouse.move(t.x + t.width / 2 + 120, t.y + t.height / 2 + 80, { steps: 8 });
    await page.mouse.up();
    const after = await box(card(page, 'a'));
    expect(after.x - before.x).toBeGreaterThan(80);
    await expect(title).not.toBeFocused();
  });

  test('stays in the middle of a loose card', async ({ page }) => {
    await seed(page);
    const c = await box(card(page, 'a'));
    const t = await box(card(page, 'a').getByRole('textbox', { name: 'List title' }));
    expect(Math.abs(t.x + t.width / 2 - (c.x + c.width / 2))).toBeLessThan(6);
  });
});

test.describe('on a phone', () => {
  const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
  test.use(phone);
  freshBoardEachTest();

  test('a tap on a collapsed list’s title types in it', async ({ page }) => {
    await seed(page);
    const title = page.locator('[data-card-id="a"]').getByRole('textbox', { name: 'List title' });
    await title.tap();
    await expect(title).toBeFocused();
    await title.fill('Soon');
    await expect(title).toHaveValue('Soon');
  });
});
