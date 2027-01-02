import { expect, test, type Page } from '@playwright/test';

// A day other than today opens for reading (owner request, 2027-01-02: an old day could be changed by accident):
// its words can be selected and copied, and only its Edit button lets them be typed in. Done, folding the day,
// shutting its group, editing another day and closing the panel all put it back to reading.

// The browser's clock is fixed to Wed 14 Oct 2026; Tue 13 and Mon 12 Oct are earlier days in the same week.
const NOW = new Date(2026, 9, 14, 10, 0, 0);
const TODAY = 'Wed 14 Oct 2026';
const TUESDAY = 'Tue 13 Oct 2026';
const MONDAY = 'Mon 12 Oct 2026';
const WEEK = '12–18 Oct';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Journal' });
const day = (page: Page, date: string) => panel(page).getByRole('button', { name: new RegExp(`^${date}`) });
/** A day's words while it can be typed in, and while it is only read. */
const box = (page: Page, date: string) => panel(page).getByRole('textbox', { name: `Journal, ${date}` });
const reading = (page: Page, date: string) => panel(page).getByRole('article', { name: `Journal, ${date}` });
const edit = (page: Page, date: string) => panel(page).getByRole('button', { name: `Edit ${date}`, exact: true });
const done = (page: Page, date: string) => panel(page).getByRole('button', { name: `Done editing ${date}`, exact: true });
const bar = (page: Page, name: string) => panel(page).getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name, exact: true });
const openJournal = async (page: Page) => {
  const button = page.locator('.corner-controls').getByRole('button', { name: 'Journal', exact: true });
  if (await button.isVisible()) return button.click();
  // On a phone the Journal button is in the top bar.
  await page.locator('header.toolbar.phone').getByRole('button', { name: 'Journal', exact: true }).tap();
};
const savedText = (page: Page, id: string) =>
  page.evaluate((key) => {
    const raw = JSON.parse(localStorage.getItem('note-board:v1')!);
    const board = Object.values(raw.boards).find((b) => (b as { name: string }).name === 'Journal') as { cards: Record<string, { text: string }> };
    return board.cards[key].text;
  }, id);
/** Selects every word of a day by dragging the mouse over it. */
const selectAll = async (page: Page, date: string) => {
  const r = (await reading(page, date).boundingBox())!;
  await page.mouse.move(r.x + 1, r.y + 20);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width - 2, r.y + r.height - 16, { steps: 5 });
  await page.mouse.up();
};

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await openJournal(page);
  await page.waitForTimeout(400);
  await page.evaluate(
    ([today, tuesday, monday]) => {
      const raw = JSON.parse(localStorage.getItem('note-board:v1')!);
      const [id] = Object.entries(raw.boards).find(([, b]) => (b as { name: string }).name === 'Journal')!;
      const board = raw.boards[id];
      const note = Object.values(board.cards)[0] as { id: string; y: number; text: string };
      note.text = `${today}\n\nmorning`;
      const rich = [
        { type: 'p', runs: [{ text: 'Went for a ' }, { text: 'walk', b: true }] },
        { type: 'hr', runs: [{ text: '---' }] },
        { type: 'bullet', runs: [{ text: 'milk' }] },
      ];
      board.cards.e1 = { ...note, id: 'e1', text: `${tuesday}\n\nWent for a walk\n---\n• milk`, rich, y: note.y + 400 };
      board.cards.e2 = { ...note, id: 'e2', text: `${monday}\n\nrain`, y: note.y + 800 };
      board.order.push('e1', 'e2');
      localStorage.setItem('note-board:v1', JSON.stringify(raw));
    },
    [TODAY, TUESDAY, MONDAY],
  );
  await page.reload();
  await openJournal(page);
  (page as Page & { errors: string[] }).errors = errors;
});
test.afterEach(async ({ page }) => {
  expect((page as Page & { errors: string[] }).errors).toEqual([]);
});

test('an earlier day opens for reading, with its looks: clicking in it and typing changes nothing', async ({ page }) => {
  await expect(box(page, TODAY)).toBeFocused(); // today can be typed in straight away, as before
  await day(page, TUESDAY).click();
  await expect(reading(page, TUESDAY)).toBeVisible();
  await expect(box(page, TUESDAY)).toHaveCount(0);
  await expect(reading(page, TUESDAY).locator('[data-b]')).toHaveText('walk');
  await expect(reading(page, TUESDAY).getByRole('separator')).toHaveCount(1);
  await expect(reading(page, TUESDAY).locator('[data-type="bullet"]')).toHaveAttribute('data-marker', '•');
  const before = await savedText(page, 'e1');
  await reading(page, TUESDAY).click();
  await page.keyboard.type('oops');
  for (const key of ['Backspace', 'Delete', 'Enter', 'Control+b', 'Control+v', 'Control+x']) await page.keyboard.press(key);
  await page.waitForTimeout(400);
  expect(await savedText(page, 'e1')).toBe(before);
  await expect(reading(page, TUESDAY)).not.toContainText('oops');
  await expect(panel(page)).toBeVisible();
});

test('Edit puts the cursor at the end of that day, and Done goes back to reading what was written', async ({ page }) => {
  await day(page, TUESDAY).click();
  await edit(page, TUESDAY).click();
  await expect(box(page, TUESDAY)).toBeFocused();
  await expect(reading(page, TUESDAY)).toHaveCount(0);
  await page.keyboard.type(' and bread');
  await expect(box(page, TUESDAY)).toContainText('milk and bread');
  await done(page, TUESDAY).click();
  await expect(reading(page, TUESDAY)).toContainText('milk and bread');
  await expect(box(page, TUESDAY)).toHaveCount(0);
  await expect(edit(page, TUESDAY)).toBeFocused(); // the same button
  await expect.poll(() => savedText(page, 'e1')).toContain('milk and bread');
  // Ctrl+Z in the panel still takes the typing back, and the day being read shows it.
  await page.keyboard.press('Control+z');
  await expect(reading(page, TUESDAY)).not.toContainText('bread');
});

test('Edit on a long day leaves it where it is on the screen', async ({ page }) => {
  await day(page, TUESDAY).click();
  await edit(page, TUESDAY).click();
  for (let i = 0; i < 40; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('the end');
  await done(page, TUESDAY).click();
  await edit(page, TUESDAY).scrollIntoViewIfNeeded();
  const before = (await edit(page, TUESDAY).boundingBox())!.y;
  await edit(page, TUESDAY).click();
  await expect(box(page, TUESDAY)).toBeFocused();
  expect((await done(page, TUESDAY).boundingBox())!.y).toBeCloseTo(before, 0);
  await page.keyboard.type('!');
  await expect(box(page, TUESDAY)).toContainText('the end!');
});

test('Edit and Done work with the keyboard: the button comes right after the date, and has a focus ring', async ({ page }) => {
  await day(page, MONDAY).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(edit(page, MONDAY)).toBeFocused();
  await expect(edit(page, MONDAY)).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(box(page, MONDAY)).toBeFocused();
  await page.keyboard.type('!');
  await expect(box(page, MONDAY)).toHaveText('rain!');
  // Escape leaves the text, not the panel, and the day can still be edited.
  await page.keyboard.press('Escape');
  await expect(box(page, MONDAY)).toHaveCount(1);
  await done(page, MONDAY).focus();
  await page.keyboard.press('Space');
  await expect(edit(page, MONDAY)).toBeFocused();
  await expect(reading(page, MONDAY)).toHaveText('rain!');
});

test('one earlier day is edited at a time, and folding it, shutting its week or closing the panel ends the editing', async ({ page }) => {
  await day(page, TUESDAY).click();
  await day(page, MONDAY).click();
  await edit(page, TUESDAY).click();
  await expect(box(page, TUESDAY)).toBeFocused();
  await edit(page, MONDAY).click();
  await expect(box(page, MONDAY)).toBeFocused();
  await expect(reading(page, TUESDAY)).toBeVisible();
  // Folded and opened again.
  await day(page, MONDAY).click();
  await expect(day(page, MONDAY)).toBeFocused();
  await day(page, MONDAY).click();
  await expect(reading(page, MONDAY)).toBeVisible();
  // Its week shut and opened again.
  await edit(page, MONDAY).click();
  await panel(page).getByRole('button', { name: WEEK, exact: true }).click();
  await panel(page).getByRole('button', { name: WEEK, exact: true }).click();
  await expect(reading(page, MONDAY)).toBeVisible();
  await expect(box(page, MONDAY)).toHaveCount(0);
  // The panel closed and opened again: the day is still open, for reading.
  await edit(page, MONDAY).click();
  await panel(page).getByRole('button', { name: 'Close journal' }).click();
  await openJournal(page);
  await expect(reading(page, MONDAY)).toBeVisible();
  await expect(box(page, TODAY)).toBeFocused();
});

test('with words of a day being read selected, the Formatting bar changes neither that day nor the note typed in last', async ({ page }) => {
  // Today's words are selected first, so a button meant for the other day would show on them.
  await page.keyboard.press('Control+a');
  await day(page, TUESDAY).click();
  const before = [await savedText(page, 'e1'), await box(page, TODAY).innerHTML()];
  await selectAll(page, TUESDAY);
  await bar(page, 'Bold').click();
  await bar(page, 'Divider').click();
  await page.waitForTimeout(400);
  expect([await savedText(page, 'e1'), await box(page, TODAY).innerHTML()]).toEqual(before);
  // The size box takes the focus itself, and the words of the other day stay the ones selected last.
  await bar(page, 'Text style').click();
  await panel(page).getByRole('combobox', { name: /^Size/ }).click();
  await panel(page).locator('.jt-sizes button', { hasText: '72' }).click();
  await page.waitForTimeout(400);
  expect([await savedText(page, 'e1'), await box(page, TODAY).innerHTML()]).toEqual(before);
  // Escape shuts the menu and leaves the keyboard in the panel, not on the board behind it.
  await panel(page).getByRole('button', { name: 'Heading 1', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(panel(page).getByRole('group', { name: 'Text style' })).toHaveCount(0);
  expect(await panel(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
  // Once a note is being typed in again, the bar works on it.
  await edit(page, TUESDAY).click();
  await page.keyboard.press('Control+a');
  await bar(page, 'Italic').click();
  await expect(box(page, TUESDAY).locator('[data-i]').first()).toBeVisible();
});

test('words copied from a day being read keep their looks when pasted in the Journal', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await day(page, TUESDAY).click();
  await selectAll(page, TUESDAY);
  await page.keyboard.press('Control+c');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Went for a walk\n---\nmilk');
  await box(page, TODAY).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+v');
  await expect(box(page, TODAY).locator('[data-b]')).toHaveText('walk');
  await expect(box(page, TODAY).getByRole('separator')).toHaveCount(1);
  await expect(reading(page, TUESDAY)).toContainText('Went for a walk');
});

for (const date of [TUESDAY, MONDAY]) {
  test(`a whole line of ${date} picked with a triple click keeps its looks when pasted in the Journal too`, async ({ page, context }) => {
    // The browser ends a triple click on a day's last line past that day: on the next one, or outside the list.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    for (const d of [TUESDAY, MONDAY]) await day(page, d).click();
    await edit(page, date).click();
    await page.keyboard.press('Control+a');
    await bar(page, 'Italic').click();
    await done(page, date).click();
    await reading(page, date).locator(':scope > div').last().click({ clickCount: 3 });
    await page.keyboard.press('Control+c');
    const words = date === TUESDAY ? 'milk' : 'rain';
    expect((await page.evaluate(() => navigator.clipboard.readText())).trim()).toBe(words);
    await box(page, TODAY).click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+v');
    await expect(box(page, TODAY).locator('[data-i]')).toHaveText(words);
  });
}

test('words of two days selected together are all copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const d of [TUESDAY, MONDAY]) await day(page, d).click();
  const from = (await reading(page, TUESDAY).boundingBox())!;
  const to = (await reading(page, MONDAY).boundingBox())!;
  await page.mouse.move(from.x + 1, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 5, to.y + 24, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('Control+c');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  for (const words of ['Went for a walk', 'milk', 'rain']) expect(copied).toContain(words);
});

test("today's page has no Edit button: it is always ready to type in", async ({ page }) => {
  await expect(box(page, TODAY)).toBeFocused();
  await expect(edit(page, TODAY)).toHaveCount(0);
  await day(page, TODAY).click();
  await day(page, TODAY).click();
  await expect(box(page, TODAY)).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('a day opens for reading, and Edit is at least 44px to press', async ({ page }) => {
    await day(page, TUESDAY).tap();
    await expect(reading(page, TUESDAY)).toBeVisible();
    await reading(page, TUESDAY).tap();
    await expect(box(page, TUESDAY)).toHaveCount(0);
    const size = (await edit(page, TUESDAY).boundingBox())!;
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
    await edit(page, TUESDAY).tap();
    await expect(box(page, TUESDAY)).toBeFocused();
    // The wider Done stays clear of the words beside it.
    const button = (await done(page, TUESDAY).boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual((await box(page, TUESDAY).boundingBox())!.x);
    await done(page, TUESDAY).tap();
    await expect(reading(page, TUESDAY)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
