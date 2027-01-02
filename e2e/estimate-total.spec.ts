import { expect, test, type Locator, type Page } from '@playwright/test';
import { box, fontsLoaded, freshBoardEachTest } from './helpers';
import { FONT_KEY, type FontSize } from '../src/model/font';

// A list's time estimates added up, "2h 15m", by its "0/3" count (owner request 2027-01-02: "the time estimate should only
// show a total if the time estimates are entered in"). On a card it takes no room, so no saved list changes height.

type Item = { id: string; text: string; done: boolean; children: Item[]; estimate?: number; folded?: boolean };
const item = (id: string, text: string, estimate?: number, more: Partial<Item> = {}): Item => ({ id, text, done: false, children: [], ...(estimate ? { estimate } : {}), ...more });
const list = (id: string, more = {}) => ({ id, kind: 'todo', title: 'Trip', items: [item(`${id}1`, 'Fly', 45), item(`${id}2`, 'Pack', 90), item(`${id}3`, 'Visa')], collapsed: false, color: null, x: 100, y: 100, w: 280, h: null, ...more });

async function seed(page: Page, cards: { id: string }[], size: FontSize = 'normal') {
  await page.evaluate(
    ({ cards, size, key }) => {
      localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board: { name: 'T', snap: true, cards: Object.fromEntries(cards.map((c) => [c.id, c])), columns: {}, order: cards.map((c) => c.id) } }));
      localStorage.setItem(key, size);
    },
    { cards, size, key: FONT_KEY },
  );
  await page.reload();
  await fontsLoaded(page);
}

const titles = { short: 'Trip', middle: 'Groceries', fills: 'Shopping list', long: 'Weekly shopping list for the whole family' };
const card = (page: Page, id: string) => page.locator(`[data-card-id="${id}"]`);
const total = (l: Locator) => l.locator('.title-total');
const picker = (page: Page) => page.getByRole('dialog', { name: 'Time estimate' });
const meets = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0.5;
/** A box around the drawn digits of a line of text, without the empty room above and below them. */
const digits = async (l: Locator) => {
  const b = await box(l);
  return { ...b, y: b.y + b.height * 0.2, height: b.height * 0.6 };
};

test.describe('on a computer', () => {
  freshBoardEachTest();

  test('it shows from the first estimate on, follows every change and undo, and goes with the last one', async ({ page }) => {
    await seed(page, [list('a', { items: [item('a1', 'Fly'), item('a2', 'Pack', undefined, { children: [item('a3', 'Socks')] })] })]);
    const a = card(page, 'a');
    const title = a.getByLabel('List title');
    await expect(a.locator('.title-count')).toHaveText('0/3');
    await expect(total(a)).toHaveCount(0);
    await expect(title).toHaveAccessibleDescription('0 of 3 done');

    const set = async (id: string, minutes: string) => {
      const row = a.locator(`[data-item-id="${id}"]`);
      await row.hover();
      await row.locator('.estimate-chip').click();
      await picker(page).getByRole('button', { name: minutes, exact: true }).click();
    };
    await set('a1', '45m');
    await expect(total(a)).toHaveText('45m');
    await set('a3', '2h'); // a sub-item's counts too
    await expect(total(a)).toHaveText('2h 45m');
    await expect(title).toHaveAccessibleDescription('0 of 3 done, time estimates: 2h 45m in total');
    await a.locator('[data-item-id="a1"]').getByRole('checkbox').check(); // ticked ones stay in, as in the "1/3"
    await expect(a.locator('.title-count')).toHaveText('1/3');
    await expect(total(a)).toHaveText('2h 45m');
    await a.locator('[data-item-id="a3"]').getByRole('checkbox').click({ modifiers: ['Alt'] }); // Won't do
    await expect(total(a)).toHaveText('45m');
    await page.keyboard.press('Control+z');
    await expect(total(a)).toHaveText('2h 45m');

    await set('a1', 'Clear');
    await set('a3', 'Clear');
    await expect(total(a)).toHaveCount(0);
    await expect(title).toHaveAccessibleDescription('1 of 3 done');
    // Worked out when shown, never saved.
    expect(await page.evaluate(() => localStorage.getItem('note-board:v1'))).not.toContain('total');
  });

  // A title made bigger with the format bar (px at Normal) takes its count with it, but not the total (code review).
  for (const [size, px] of [['normal', 16], ['larger', 16], ['huge', 16], ['largest', 16], ['enormous', 16], ['normal', 24], ['huge', 24], ['normal', 32], ['huge', 32]] as const)
    test(`it covers nothing, the count stays whole, and the list is as tall as without it, at ${size} text with a ${px}px title`, async ({ page }) => {
      // "0/12", in three rows: the last item's sub-items are folded.
      const items = (id: string) => [item(`${id}1`, 'Fly', 45), item(`${id}2`, 'Pack', 90), item(`${id}3`, 'Visa', undefined, { folded: true, children: Array.from({ length: 9 }, (_, i) => item(`${id}s${i}`, 'Form')) })];
      const all = Object.entries(titles).flatMap(([name, title], i) => [200, 240, 320].map((w, j) => list(`${name}${w}`, { title, w, x: 60 + i * 360, y: 60 + j * 420, items: items(`${name}${w}`), style: { size: px } })));
      await seed(page, all, size);
      let shown = 0;
      for (const { id, w } of all) {
        const c = card(page, id);
        const what = `${id} at ${size}`;
        const rest = [await box(c), await box(c.locator('.card-title')), await box(c.locator('.title-count'))];
        const count = await digits(c.locator('.title-count'));
        const visible = (await total(c).isVisible()) && (await box(total(c))).width > 1;
        // A card at its default width or wider has room for it, up to 150%; the narrowest up to 130%.
        if (px === 16 && (w >= 240 ? ['normal', 'larger', 'huge'].includes(size) : ['normal', 'larger'].includes(size))) expect(visible, `${what}, shown`).toBe(true);
        if (visible) {
          shown++;
          const t = await digits(total(c));
          const edge = await box(c);
          expect(t.x, `${what}, inside the card`).toBeGreaterThanOrEqual(edge.x);
          const name = { ...rest[1], y: rest[1].y + rest[1].height * 0.3, height: rest[1].height * 0.4 };
          for (const [part, b] of Object.entries({ title: name, count, tag: await box(c.locator('.estimate-chip').first()), box: await box(c.getByRole('checkbox').first()), arrow: await digits(c.getByRole('button', { name: 'Collapse card' })) }))
            expect(meets(t, b), `${what}, over the ${part}`).toBe(false);
          // Not cut short.
          expect(await total(c).evaluate((el) => el.scrollWidth - el.clientWidth), `${what}, cut`).toBeLessThanOrEqual(1);
        }
        // While the title row is pointed at, the Focus button is clear of the count and the total, and nothing but the count moves.
        const was = await box(total(c)).catch(() => null);
        await c.locator('.card-header').hover({ position: { x: 20, y: 14 } });
        await page.waitForTimeout(150);
        const focus = c.getByRole('button', { name: 'Focus card' });
        if ((await focus.count()) && (await focus.evaluate((el) => getComputedStyle(el).opacity)) === '1') {
          const f = await box(focus);
          expect(meets(f, await digits(c.locator('.title-count'))), `${what}, button and count`).toBe(false);
          if (visible) expect(meets(f, await digits(total(c))), `${what}, button and total`).toBe(false);
          expect(meets(f, await digits(c.getByRole('button', { name: 'Collapse card' }))), `${what}, button and arrow`).toBe(false);
          expect(await focus.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el; }), `${what}, the button can be pressed`).toBe(true);
        }
        if (visible) expect(await box(total(c)), `${what}, moved`).toEqual(was);
        await page.mouse.move(5, 300);
        // The same list without it: the same height, and its title and count in the same place.
        await c.evaluate((el) => {
          el.querySelector('.title-total')!.remove();
          el.querySelector('.has-total')!.classList.remove('has-total');
        });
        expect([await box(c), await box(c.locator('.card-title')), await box(c.locator('.title-count'))], `${what}, list, title and count`).toEqual(rest);
      }
      expect(shown).toBeGreaterThan(0);
    });

  // Owner report, 2027-01-02: "the numbers on the boards are not properly adjacent to the container or checklist text".
  test('the total sits right after the count, level with it, and each time tag right after its item\'s words', async ({ page }) => {
    const parent = item('wide4', 'Bags', 30, { children: [item('wide5', 'Socks')] });
    await seed(page, [list('wide', { w: 420, items: [item('wide1', 'Fly', 45), item('wide2', 'Pack the car and the tent', 90), item('wide3', 'Visa'), parent] }), list('long', { title: titles.long, w: 280, y: 420 })]);
    for (const id of ['wide', 'long']) {
      const [t, n] = [await box(total(card(page, id))), await box(card(page, id).locator('.title-count'))];
      expect(Math.abs(t.y + t.height / 2 - (n.y + n.height / 2)), `${id}, level with the count`).toBeLessThanOrEqual(1);
      const gap = t.x - (n.x + n.width);
      expect(gap, `${id}, after the count`).toBeGreaterThanOrEqual(3);
      expect(gap, `${id}, next to the count`).toBeLessThanOrEqual(10);
    }
    for (const id of ['wide1', 'wide2', 'wide4']) {
      const row = card(page, 'wide').locator(`[data-item-id="${id}"]`).first();
      // Where the words end (and the "0/1" after them, when there is one).
      const end = await row.evaluate((li) => {
        const count = li.querySelector('.item-count');
        if (count) return count.getBoundingClientRect().right;
        const field = li.querySelector('textarea')!;
        const cs = getComputedStyle(field);
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        return field.getBoundingClientRect().x + parseFloat(cs.paddingLeft) + ctx.measureText(field.value).width;
      });
      const tag = await box(row.locator('.estimate-chip').first());
      expect(tag.x - end, `${id}, after the words`).toBeGreaterThanOrEqual(3);
      expect(tag.x - end, `${id}, next to the words`).toBeLessThanOrEqual(16);
    }
    // A press on the words still types there.
    const words = card(page, 'wide').locator('[data-item-id="wide1"] textarea');
    await words.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' to Rome');
    await expect(words).toHaveValue('Fly to Rome');
    // So does a press on the free room after the tag, as it did when the text box filled the row.
    await page.mouse.click(5, 600);
    const row = card(page, 'wide').locator('[data-item-id="wide1"]');
    const [r, tag] = [await box(row), await box(row.locator('.estimate-chip').first())];
    await page.mouse.click(tag.x + tag.width + 30, r.y + r.height / 2);
    await expect(words).toBeFocused();
    await page.keyboard.type('!');
    await expect(words).toHaveValue('Fly to Rome!');
  });

  test('a long item with a time tag wraps the same with or without a count', async ({ page }) => {
    const words = 'Something with a much longer piece of text that wraps onto a second line here';
    await seed(page, [list('a', { items: [item('a1', words, 90, { children: [item('a2', 'Socks')] }), item('a3', words, 90)] })]);
    const height = async (id: string) => (await box(card(page, 'a').locator(`[data-item-id="${id}"] textarea`).first())).height;
    expect(await height('a1')).toBe(await height('a3'));
  });

  test('a collapsed list shows none (as it shows no count), and the focus view has it beside the count', async ({ page }) => {
    await seed(page, [list('a')]);
    const a = card(page, 'a');
    await a.locator('.card-header').hover();
    await a.getByRole('button', { name: 'Focus card' }).click();
    const view = page.getByRole('dialog', { name: /Focus/ });
    await expect(total(view)).toHaveText('2h 15m');
    await expect(view.getByLabel('List title')).toHaveAccessibleDescription('0 of 3 done, time estimates: 2h 15m in total');
    const [t, n] = [await box(total(view)), await box(view.locator('.title-count'))];
    expect(t.x).toBeGreaterThan(n.x + n.width);
    expect(Math.abs(t.y + t.height / 2 - (n.y + n.height / 2)), 'level with the count').toBeLessThanOrEqual(0.5);
    await page.keyboard.press('Escape');
    await a.getByRole('button', { name: 'Collapse card' }).click();
    await expect(total(a)).toHaveCount(0);
  });

  test('in the Checklist panel each list has its own, and a narrow panel keeps Clean up in reach', async ({ page }) => {
    const panel = page.getByRole('complementary', { name: 'Checklist', exact: true });
    const open = () => page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
    await open();
    await panel.getByLabel('Item text').first().click();
    await page.keyboard.type('Plan trip');
    await expect(total(panel)).toHaveCount(0);
    await panel.getByLabel('Add an evening item').fill('Laundry');
    for (const [text, minutes] of [['Plan trip', '1h'], ['Laundry', '45m']]) {
      const row = panel.locator('[data-item-id]').filter({ has: page.getByText(text) }).first();
      await row.hover();
      await row.getByRole('button', { name: 'Add a time estimate' }).click();
      await picker(page).getByRole('button', { name: minutes, exact: true }).click();
    }
    await expect(panel.locator('.history-head .title-total')).toHaveText('1h');
    await expect(panel.getByRole('region', { name: 'This Evening' }).locator('.title-total')).toHaveText('45m');
    await expect(panel.getByRole('region', { name: 'Later' }).locator('.title-total')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /^This Evening/ })).toHaveAccessibleName(/Time estimates: 45m in total/);

    await panel.getByRole('checkbox').first().check();
    const head = panel.locator('.history-head');
    const clear = async () => {
      const parts = [];
      for (const l of [head.locator('h2'), head.locator('.title-count'), total(head), head.getByRole('button', { name: 'Clean up' }), head.getByRole('button', { name: 'Close checklist' })]) if (await l.isVisible()) parts.push(await box(l));
      for (let i = 1; i < parts.length; i++) expect(parts[i].x).toBeGreaterThanOrEqual(parts[i - 1].x + parts[i - 1].width - 0.5);
      const edge = await box(panel);
      expect(parts.at(-1)!.x + parts.at(-1)!.width).toBeLessThanOrEqual(edge.x + edge.width);
    };
    await expect(total(head)).toBeVisible();
    await clear();
    await page.evaluate(() => localStorage.setItem('note-board:panel-widths', JSON.stringify({ checklist: 300 })));
    await page.reload();
    if (!(await panel.isVisible())) await open();
    await expect(head.getByRole('button', { name: 'Clean up' })).toBeVisible();
    await expect(total(head)).toBeHidden(); // no room beside Clean up
    await clear();
  });
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  freshBoardEachTest();

  test('a list shows its total, clear of its count and its buttons', async ({ page }) => {
    await seed(page, [list('a', { title: 'Groceries', w: 240 }), list('b', { title: titles.long, w: 240, y: 400 })]);
    for (const id of ['a', 'b']) {
      const c = card(page, id);
      await expect(total(c)).toHaveText('2h 15m');
      await c.locator('.card-title input').tap();
      const t = await digits(total(c));
      for (const b of [await digits(c.locator('.title-count')), await box(c.locator('.estimate-chip').first()), await digits(c.getByRole('button', { name: 'Collapse card' }))]) expect(meets(t, b), id).toBe(false);
      await page.keyboard.press('Escape');
    }
  });
});
