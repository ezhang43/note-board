import { expect, test, type Locator, type Page } from '@playwright/test';
import { add, fontsLoaded, freshBoardEachTest, togglePanel } from './helpers';
import { FONT_KEY } from '../src/model/font';
import { EXAMPLE, TEMPLATES, templateBoard } from '../src/model/templates';
import { serializeWorkspace } from '../src/model/workspace';

// The app is written in Nunito (owner pick, 2027-01-01: "Use the fitted rounder font"). The page first asks only for the
// two weights everything is written in (all the sign-in screen needs, job 165a); once the board opens, the rest of the
// typefaces (the board's text styles: Mono, Lora, Caveat, and Nunito's italics) follow.

freshBoardEachTest();

const css = (l: Locator, name: string) => l.evaluate((el, n) => getComputedStyle(el).getPropertyValue(n), name);
/** Letter spacing as a share of the letters' size. */
const spacing = async (l: Locator) => (parseFloat(await css(l, 'letter-spacing')) || 0) / parseFloat(await css(l, 'font-size'));

test('the board brings in every typeface it offers', async ({ page }) => {
  await expect(page.getByTestId('canvas')).toBeVisible();
  const sheets = await page.locator('link[rel="stylesheet"][href*="fonts.googleapis.com"]').evaluateAll((els) => els.map((el) => decodeURIComponent((el as HTMLLinkElement).href)));
  const all = sheets.join(' ');
  for (const family of ['Nunito:wght@500;700', 'Nunito:ital', 'IBM+Plex+Mono', 'Lora', 'Caveat']) expect(all, family).toContain(family);
  expect(all).not.toContain('IBM+Plex+Sans');
});

test('cards, menus and panels are in the rounder letters, at a medium weight and a touch closer together', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('Gate closes early');
  const note = page.getByLabel('Note text');
  await togglePanel(page, 'Habits');
  const addHabit = page.getByRole('complementary', { name: 'Habits', exact: true }).getByRole('button', { name: 'Add a habit' });
  for (const l of [note, page.locator('header.toolbar').getByRole('button', { name: 'Note', exact: true }), addHabit]) {
    expect(await css(l, 'font-family')).toMatch(/^"?Nunito/);
    expect(await spacing(l)).toBeLessThan(-0.008);
    expect(await spacing(l)).toBeGreaterThan(-0.018);
  }
  await fontsLoaded(page);
  // Regular text has no weight of its own here, so the browser takes the medium one (500), and bold takes 700.
  const weights = await page.evaluate(() => [...new Set([...document.fonts].filter((f) => f.family.replaceAll('"', '') === 'Nunito').map((f) => f.weight))].sort());
  expect(weights).toEqual(['500', '700']);
  expect(await page.evaluate(() => document.fonts.check('500 14px Nunito')), 'the letters have arrived').toBe(true);
});

test('text given another typeface keeps that typeface’s own spacing', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('Dear diary');
  const note = page.getByLabel('Note text');
  await note.selectText();
  const bar = page.getByRole('toolbar', { name: 'Text format' });
  await bar.getByRole('button', { name: 'Font' }).click();
  await page.getByRole('menuitemradio', { name: 'Handwritten' }).click();
  await expect.poll(() => css(note, 'font-family')).toMatch(/^"?Caveat/);
  expect(await css(note, 'letter-spacing')).toBe('normal');
});

test('words in the Journal are spaced by their own size, and by their own typeface', async ({ page }) => {
  await page.evaluate(() => {
    // The Journal's own markup (RichEditor.tsx), at two sizes and in another typeface.
    const p = document.body.appendChild(document.createElement('div'));
    p.className = 'rich';
    p.innerHTML = '<p data-type="p"><span id="big" style="font-size: 4em">Big</span><span id="serif" data-font="serif" style="font-size: 2em">Serif</span></p>';
  });
  expect(await spacing(page.locator('#big'))).toBeCloseTo(-0.015, 3);
  expect(await css(page.locator('#serif'), 'letter-spacing')).toBe('normal');
});

test('a title can still be set to Rounded, which a note has no need for', async ({ page }) => {
  const bar = page.getByRole('toolbar', { name: 'Text format' });
  const fonts = page.getByRole('menu', { name: 'Fonts' }).getByRole('menuitemradio');
  await add(page, 'Checklist', { stayInTitle: true });
  await page.keyboard.type('Groceries');
  const title = page.getByLabel('List title');
  await title.selectText();
  await bar.getByRole('button', { name: 'Font' }).click();
  await expect(fonts).toHaveText(['Standard', 'Serif', 'Rounded', 'Handwritten', 'Typewriter']);
  expect(await css(fonts.nth(0), 'font-family')).toMatch(/^"?Familjen/);
  await page.getByRole('menuitemradio', { name: 'Rounded' }).click();
  await expect.poll(() => css(title, 'font-family')).toMatch(/^"?Nunito/);

  await add(page, 'Note');
  await page.keyboard.type('Dear diary');
  await page.getByLabel('Note text').selectText();
  await bar.getByRole('button', { name: 'Font' }).click();
  await expect(fonts).toHaveText(['Standard', 'Serif', 'Handwritten', 'Typewriter']);
});

test('a title in another typeface is spaced as it always was, so no saved title gets wider', async ({ page }) => {
  await add(page, 'Checklist', { stayInTitle: true });
  await page.keyboard.type('Groceries');
  const title = page.getByLabel('List title');
  await title.selectText();
  await page.getByRole('toolbar', { name: 'Text format' }).getByRole('button', { name: 'Font' }).click();
  await page.getByRole('menuitemradio', { name: 'Serif' }).click();
  await expect.poll(() => css(title, 'font-family')).toMatch(/^"?Lora/);
  expect(await spacing(title)).toBeCloseTo(-0.01, 3);
});

/** How tall every text on a card is, top to bottom, in the app's letters and in the ones it had before (IBM Plex Sans). */
async function heights(page: Page) {
  return page.evaluate(async () => {
    const measure = () => [...document.querySelectorAll<HTMLElement>('.card .grow')].map((el) => el.offsetHeight);
    const words = [...document.querySelectorAll<HTMLElement>('.card .grow')].map((el) => el.dataset.value ?? '');
    const now = measure();
    const before = document.createElement('style');
    before.textContent = `:root { --font: 'IBM Plex Sans', sans-serif; } body, .grow { letter-spacing: normal !important; }`;
    document.head.append(before);
    const loaded = (await document.fonts.load('400 14px "IBM Plex Sans"')).length > 0;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const was = measure();
    before.remove();
    return { loaded, texts: words.map((text, i) => ({ text, now: now[i], was: was[i] })) };
  });
}

// The widths templates' boards were saved at before 2027-01-02 (280, cards unsized).
const atSavedWidths = (b: ReturnType<typeof templateBoard>) => ({
  ...b,
  columns: Object.fromEntries(Object.entries(b.columns).map(([id, c]) => [id, { ...c, w: 280 }])),
  cards: Object.fromEntries(Object.entries(b.cards).map(([id, c]) => [id, { ...c, w: null }])),
});

// "No saved block gets taller" from a change of letters, at the sizes most people use (checked up to Huge; at 175% and
// 200% a few long texts take one more line, which the owner saw before choosing).
for (const size of ['small', 'normal', 'huge']) {
  test(`no text on the templates' boards takes more lines than it did before (${size})`, async ({ page }) => {
    let counted = 0;
    for (const t of [...TEMPLATES, EXAMPLE]) {
      const board = serializeWorkspace({ home: 'home', boards: { home: atSavedWidths(templateBoard(t)) } });
      await page.evaluate(([k, s, b]) => { localStorage.setItem(k, s); localStorage.setItem('note-board:v1', b); }, [FONT_KEY, size, board]);
      await page.reload();
      await page.addStyleTag({ url: 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&display=swap' }); // (waits for the sheet)
      await expect(page.locator('.card').first()).toBeVisible();
      await fontsLoaded(page);
      const { loaded, texts } = await heights(page);
      expect(loaded, 'the letters to compare with').toBe(true);
      counted += texts.length;
      expect(texts.filter((x) => x.now > x.was + 4), t.id).toEqual([]);
    }
    expect(counted).toBeGreaterThan(50);
  });
}
