import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, freshBoardEachTest, toggleHistory } from './helpers';

// Owner request 2027-01-02: "the timer should also be put on the main checklist as well" (it takes back "no time estimates in
// the Main checklist", 2026-12-04). Its items have the same clock and time tag as items on a board, between the dots and the moon.

const panel = (page: Page) => page.getByRole('complementary', { name: 'Checklist', exact: true });
const main = (page: Page) => panel(page).locator('.checklist-sheet').first();
const evening = (page: Page) => panel(page).getByRole('region', { name: 'This Evening', exact: true });
const later = (page: Page) => panel(page).getByRole('region', { name: 'Later', exact: true });
const rowOf = (l: Locator, n = 0) => l.locator('[data-item-id]').nth(n);
const clock = (row: Locator) => row.getByRole('button', { name: 'Add a time estimate' });
const tag = (row: Locator, label: string) => row.getByRole('button', { name: `Time estimate: ${label}` });
const picker = (page: Page) => page.getByRole('dialog', { name: 'Time estimate' });
const box = async (l: Locator) => (await l.boundingBox())!;
/** The estimates saved on the Main checklist board's items, by their text. */
const saved = (page: Page) =>
  page.evaluate(() => {
    const ws = JSON.parse(localStorage.getItem('note-board:v1') ?? '{}');
    const out: Record<string, number | null> = {};
    type Item = { text: string; estimate?: number; children: Item[] };
    const walk = (items: Item[]) => items.forEach((i) => ((out[i.text] = i.estimate ?? null), walk(i.children)));
    for (const b of Object.values(ws.boards ?? {}) as { name: string; cards: Record<string, { items?: Item[] }> }[])
      if (b.name === 'Main checklist') Object.values(b.cards).forEach((c) => walk(c.items ?? []));
    return out;
  });

/** "Plan trip" with the sub-item "Book hotel". */
async function openWithItems(page: Page) {
  await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).click();
  await page.keyboard.type('Plan trip');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Book hotel');
}

test.describe('on a computer', () => {
  freshBoardEachTest();

  test('an item’s clock sets a time, which is saved; Ctrl+Z takes it off and leaves the board as it is', async ({ page }) => {
    await add(page, 'Note');
    await page.keyboard.type('Board note');
    await page.keyboard.press('Escape');
    await openWithItems(page);
    const [top, sub] = [rowOf(main(page)), rowOf(main(page), 1)];

    await top.hover();
    await expect(clock(top)).toHaveCSS('opacity', '1');
    await clock(top).click();
    await picker(page).getByRole('button', { name: '30m' }).click();
    await expect(tag(top, '30m')).toBeVisible();
    await expect(tag(top, '30m')).toBeFocused();

    await sub.hover();
    await clock(sub).click();
    await picker(page).getByLabel('Minutes').fill('90');
    await page.keyboard.press('Enter');
    await expect(tag(sub, '1h 30m')).toBeVisible();
    await expect.poll(() => saved(page)).toEqual({ 'Plan trip': 30, 'Book hotel': 90 });

    await page.keyboard.press('Control+z');
    await expect(tag(sub, '1h 30m')).toHaveCount(0);
    await expect(tag(top, '30m')).toBeVisible();
    await expect(page.locator('.canvas [data-card-id]')).toHaveCount(1);
  });

  test('items in This Evening and Later have it too, and a time goes along to This Evening', async ({ page }) => {
    await openWithItems(page);
    await later(page).getByLabel('Add a later item').click();
    await page.keyboard.type('Paint fence');
    const fence = rowOf(later(page));
    await fence.hover();
    await clock(fence).click();
    await picker(page).getByRole('button', { name: '2h' }).click();
    await expect(tag(fence, '2h')).toBeVisible();

    await fence.hover();
    await fence.getByRole('button', { name: 'Move to This Evening' }).click();
    await expect(tag(rowOf(evening(page)), '2h')).toBeVisible();
    await rowOf(evening(page)).hover();
    await tag(rowOf(evening(page)), '2h').click();
    await picker(page).getByRole('button', { name: 'Clear' }).click();
    await expect(clock(rowOf(evening(page)))).toBeVisible();
  });

  test('the trash can, dots, clock and moon sit side by side, never over the text or each other, at every text size', async ({ page }) => {
    await openWithItems(page);
    for (let step = 0; step < 12; step++) {
      for (const n of [0, 1]) {
        const row = rowOf(main(page), n);
        await row.hover();
        const shown = [row.getByLabel('Item text'), row.locator('.item-trash'), row.locator('.item-grip')];
        // From 225% up an item has no clock, as on a board.
        const big = await panel(page).evaluate((el) => parseFloat(el.style.getPropertyValue('--fs')) >= 2.25);
        if (big) await expect(clock(row)).toBeHidden();
        else shown.push(clock(row));
        if (n === 0) {
          shown.push(row.getByRole('button', { name: 'Move to This Evening' }));
          // The moon is as big as the trash can, as the clock is.
          const moon = await box(row.locator('.item-evening svg'));
          expect(moon.width, `step ${step}`).toBeCloseTo(await row.locator('.item-trash').evaluate((el) => parseFloat(getComputedStyle(el, '::after').width)), 1);
        }
        const at = await Promise.all(shown.map(box));
        for (let i = 1; i < at.length; i++) expect(at[i].x, `step ${step}, row ${n}, button ${i}`).toBeGreaterThanOrEqual(at[i - 1].x + at[i - 1].width - 0.5);
        const r = await box(row);
        expect(at[at.length - 1].x + at[at.length - 1].width, `step ${step}, row ${n}`).toBeLessThanOrEqual(r.x + r.width + 0.5);
      }
      await rowOf(main(page)).getByLabel('Item text').focus();
      await page.keyboard.press('Control+=');
    }
  });

  test('with the Main checklist board itself open, the box opens beside the clock that was pressed', async ({ page }) => {
    await openWithItems(page);
    // (from a search on all boards, as it isn't in the Boards menu)
    await page.mouse.click(1000, 820);
    await page.keyboard.press('Control+f');
    const search = page.getByRole('searchbox', { name: 'Search the board' });
    await search.fill('Plan trip');
    await page.getByRole('search').getByRole('button', { name: 'All boards', exact: true }).click();
    await search.press('Enter');
    await expect(page.getByLabel('Board name')).toHaveValue('Main checklist');
    await page.keyboard.press('Escape');
    await expect(page.locator('.canvas [data-item-id]')).toHaveCount(2);
    for (const row of [rowOf(main(page)), rowOf(page.locator('.canvas'))]) {
      await row.hover();
      await clock(row).click();
      await expect(picker(page)).toHaveCSS('opacity', '1');
      const [c, p] = [await box(clock(row)), await box(picker(page))];
      expect(Math.abs(p.y - (c.y + c.height + 6))).toBeLessThanOrEqual(1);
      expect(p.x).toBeLessThan(c.x + c.width);
      expect(p.x + p.width).toBeGreaterThan(c.x);
      await page.keyboard.press('Escape');
      await expect(clock(row)).toBeFocused();
    }
  });

  test('the box stays by its item when the panel scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 420 });
    await openWithItems(page);
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Enter');
      await page.keyboard.type(`Item ${i}`);
    }
    await panel(page).evaluate((el) => (el.scrollTop = 60));
    const row = rowOf(main(page), 5);
    await row.hover();
    await clock(row).click();
    await expect(picker(page)).toHaveCSS('opacity', '1');
    await panel(page).evaluate((el) => (el.scrollTop = 0));
    await expect.poll(async () => Math.abs((await box(picker(page))).y - ((await box(clock(row))).y + (await box(clock(row))).height + 6))).toBeLessThanOrEqual(1);
  });

  test('scrolling the item out of the panel closes the box, and the keyboard stays in the panel', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 420 });
    await openWithItems(page);
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Enter');
      await page.keyboard.type(`Item ${i}`);
    }
    await panel(page).evaluate((el) => (el.scrollTop = 0));
    await rowOf(main(page), 3).hover();
    await clock(rowOf(main(page), 3)).click();
    await expect(picker(page)).toHaveCSS('opacity', '1');
    await panel(page).evaluate((el) => (el.scrollTop = 600));
    await expect(picker(page)).toHaveCount(0);
    expect(await panel(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
    expect(await panel(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(300); // it didn't jump back
  });

  test('a panel too narrow for its text size has no clock, so the words keep their room; a wider one has it again', async ({ page }) => {
    await openWithItems(page);
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+='); // 150%
    const top = rowOf(main(page));
    await top.hover();
    await expect(clock(top)).toBeVisible();
    await page.getByRole('separator', { name: 'Resize checklist' }).focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft'); // 300px
    await expect.poll(async () => (await box(panel(page))).width).toBe(300);
    await expect(clock(top)).toBeHidden();
    const [text, trash] = [await box(top.getByLabel('Item text')), await box(top.locator('.item-trash'))];
    expect(text.width).toBeGreaterThan(80);
    expect(text.x + text.width).toBeLessThanOrEqual(trash.x + 0.5);
  });

  test('the box closes when its panel goes, as when the window becomes as narrow as a phone', async ({ page }) => {
    await openWithItems(page);
    await toggleHistory(page);
    await rowOf(main(page)).hover();
    await clock(rowOf(main(page))).click();
    await expect(picker(page)).toBeVisible();
    await page.setViewportSize({ width: 500, height: 800 });
    await expect(panel(page)).toHaveCount(0);
    await expect(picker(page)).toHaveCount(0);
  });

  test('an old version being looked at shows the time as plain text, with no clock', async ({ page }) => {
    await openWithItems(page);
    const [top, sub] = [rowOf(main(page)), rowOf(main(page), 1)];
    await top.hover();
    await clock(top).click();
    await picker(page).getByRole('button', { name: '45m' }).click();
    await expect.poll(() => saved(page)).toEqual({ 'Plan trip': 45, 'Book hotel': null });
    await toggleHistory(page);
    await page.getByRole('complementary', { name: 'Version history' }).getByRole('region').getByRole('button').first().click();
    await expect(panel(page).getByText('Viewing an old version')).toBeVisible();
    await expect(top.getByText('45m')).toBeVisible();
    await expect(top.getByRole('button', { name: /estimate/ })).toHaveCount(0);
    await expect(clock(sub)).toHaveCount(0);
  });
});

/** How wide an area a finger can press around the button `cls`, at its middle; another button's or strip's area doesn't count. */
const pressable = (row: Locator, cls: string) =>
  row.evaluate((el, cls) => {
    const b = el.querySelector(cls)!;
    const r = b.getBoundingClientRect();
    let n = 0;
    for (let x = 0; x < innerWidth; x++) if (b.contains(document.elementFromPoint(x + 0.5, r.y + r.height / 2))) n++;
    return n;
  }, cls);

test.describe('on a tablet', () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });
  freshBoardEachTest();

  test('the panel’s resize strip doesn’t cover the moon’s press area, nor a sub-item’s clock', async ({ page }) => {
    await page.locator('.corner-controls').getByRole('button', { name: 'Checklist', exact: true }).tap();
    await main(page).getByLabel('Item text').tap();
    await page.keyboard.type('Plan trip');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Book hotel');
    expect(await pressable(rowOf(main(page), 1), '.estimate-chip')).toBeGreaterThanOrEqual(39);
    await rowOf(main(page)).getByLabel('Item text').tap();
    await expect(clock(rowOf(main(page)))).toBeVisible();
    expect(await pressable(rowOf(main(page)), '.item-evening')).toBeGreaterThanOrEqual(43);
    expect(await pressable(rowOf(main(page)), '.estimate-chip')).toBeGreaterThanOrEqual(31);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  freshBoardEachTest();

  test('the clock shows on the item being typed in, easy to tap beside the moon, and a parent’s count never reaches it', async ({ page }) => {
    await page.locator('.phone-top-button[aria-label="Checklist"]').tap();
    await main(page).getByLabel('Item text').tap();
    await page.keyboard.type('Plan trip');
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Enter');
      if (!i) await page.keyboard.press('Tab');
      await page.keyboard.type(`Sub ${i}`);
    }
    const [top, sub] = [rowOf(main(page)), rowOf(main(page), 1)];
    await expect(clock(top)).toBeHidden(); // another item is being typed in

    await top.getByLabel('Item text').tap();
    await expect(clock(top)).toBeVisible();
    expect(await pressable(top, '.item-evening')).toBeGreaterThanOrEqual(43);
    expect(await pressable(top, '.estimate-chip')).toBeGreaterThanOrEqual(31);
    const [text, grip, c, moon] = [await box(top.getByLabel('Item text')), await box(top.locator('.item-grip')), await box(clock(top)), await box(top.locator('.item-evening'))];
    expect(text.x + text.width).toBeLessThanOrEqual(grip.x + 0.5);
    expect(grip.x + grip.width).toBeLessThanOrEqual(c.x + 0.5);
    expect(c.x + c.width).toBeLessThanOrEqual(moon.x + 0.5);
    // The text can end at its right edge, so a whole "0/12" must fit between there and the clock's icon.
    await expect(top.locator('.item-count')).toHaveText('0/12');
    const need = await top.locator('.item-count').evaluate((el) => el.getBoundingClientRect().width + parseFloat(getComputedStyle(el).marginLeft));
    expect(c.x + (c.width - 14) / 2 - (text.x + text.width)).toBeGreaterThanOrEqual(need);

    await sub.getByLabel('Item text').tap();
    expect(await pressable(sub, '.estimate-chip')).toBeGreaterThanOrEqual(43);
    // Nothing sticks out of the panel, so it can't slide sideways.
    expect(await panel(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await clock(sub).tap();
    await picker(page).getByRole('button', { name: '15m' }).tap();
    await expect(tag(sub, '15m')).toBeVisible();
  });

  test('a deep sub-item with big text keeps room for its words on a small phone', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.locator('.phone-top-button[aria-label="Checklist"]').tap();
    await main(page).getByLabel('Item text').tap();
    for (let i = 0; i < 5; i++) {
      if (i) await page.keyboard.press('Enter');
      if (i) await page.keyboard.press('Tab');
      await page.keyboard.type(`Level ${i}`);
    }
    await expect.poll(async () => Object.keys(await saved(page))).toContain('Level 4');
    await page.evaluate(() => {
      const ws = JSON.parse(localStorage.getItem('note-board:v1')!);
      type Item = { style?: object; children: Item[] };
      const size = (items: Item[]) => items.forEach((i) => ((i.style = { size: 36 }), size(i.children)));
      for (const b of Object.values(ws.boards) as { cards: Record<string, { items?: Item[] }> }[]) Object.values(b.cards).forEach((c) => size(c.items ?? []));
      localStorage.setItem('note-board:v1', JSON.stringify(ws));
    });
    await page.reload();
    await page.locator('.phone-top-button[aria-label="Checklist"]').tap();
    const deep = rowOf(main(page), 4);
    expect((await box(deep.getByLabel('Item text'))).width).toBeGreaterThanOrEqual(31);
    expect(await panel(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  });
});
