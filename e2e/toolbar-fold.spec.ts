import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { box, cards, fontsLoaded } from './helpers';

// The toolbar holds board tools only (owner pick, 2026-12-31, "B"): Version history, Completed, Visualizer, File,
// Appearance, AI settings, Keyboard shortcuts, Feedback, Buy me a coffee and Sign out are in ⋯ at every width.
// Below 1180px wide (owner pick, 2026-10-22, job #165b) Brain dump, Tidy with AI and Arrange fold into ⋯ too (Share
// and Clean up stay); at 880px and below the Add and Color buttons show icons only. It has to fit, with nothing cut off.

const sample = fileURLToPath(new URL('./fixtures/milanote-sample.md', import.meta.url));
const toolbar = (page: Page) => page.locator('header.toolbar');
const more = (page: Page) => toolbar(page).getByRole('button', { name: 'More', exact: true });
const moreMenu = (page: Page) => page.getByRole('dialog', { name: 'More' });
const IN_MORE = ['Version history', 'Completed', 'Visualizer', 'File', 'Appearance', 'AI settings', 'Keyboard shortcuts', 'Feedback', 'Buy me a coffee', 'Sign out'];
/** The names of the rows in ⋯, one list for each group between its lines. */
const groups = (page: Page) => moreMenu(page).locator('.phone-rows').evaluateAll((els) => els.map((g) => [...g.querySelectorAll('.tb-button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)));

/** A demo person who is "signed in": Feedback, Share and Sign out all show, as on the published site. */
async function start(page: Page, width: number) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width, height: 800 });
  await page.goto(`/?signed-in&demo-user=Fold${Math.random().toString(36).slice(2, 8)}`);
  await fontsLoaded(page);
  return errors;
}

/** Nothing sticks out sideways: the toolbar, the page, and every control in the toolbar. */
async function expectFits(page: Page, width: number) {
  expect(await toolbar(page).evaluate((el) => el.scrollWidth <= el.clientWidth), `toolbar fits at ${width}px`).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page fits at ${width}px`).toBe(true);
  const last = await toolbar(page).locator('> *').last().boundingBox();
  expect(last!.x + last!.width, `last control inside the window at ${width}px`).toBeLessThanOrEqual(width);
}

for (const width of [600, 667, 768, 834, 1024, 1179]) {
  test(`at ${width}px the toolbar fits, with Clean up and Share visible and the rest in ⋯`, async ({ page }) => {
    const errors = await start(page, width);
    await expectFits(page, width);
    for (const name of ['Clean up', 'Share']) await expect(toolbar(page).getByRole('button', { name, exact: true })).toBeVisible();
    for (const name of ['Arrange', 'Brain dump', ...IN_MORE]) await expect(toolbar(page).getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(more(page)).toBeVisible();
    // The Add buttons keep their names (and tooltips) whether or not their words show.
    for (const name of ['Note', 'Checklist', 'New container']) await expect(toolbar(page).getByRole('button', { name, exact: true })).toBeVisible();
    // The ⋯ menu itself stays inside the window.
    await more(page).click();
    expect(await groups(page)).toEqual([['Brain dump', 'Arrange'], IN_MORE.slice(0, 4), IN_MORE.slice(4, 7), IN_MORE.slice(7, 9), ['Sign out']]);
    const m = await box(moreMenu(page));
    expect(m.x).toBeGreaterThanOrEqual(0);
    expect(m.x + m.width).toBeLessThanOrEqual(width);
    expect(errors).toEqual([]);
  });
}

for (const width of [1180, 1280, 1440]) {
  test(`at ${width}px the toolbar holds board tools only, and everything else is in ⋯ in four groups`, async ({ page }) => {
    await start(page, width);
    await expectFits(page, width);
    // Left to right, after the board's name: eleven buttons, each with its word where it has one.
    const names = await toolbar(page).locator('.toolbar-spacer ~ *').evaluateAll((els) => els.flatMap((el) => (el.matches('button') ? [el] : [...el.querySelectorAll('button')])).map((b) => b.getAttribute('aria-label') ?? b.textContent));
    expect(names).toEqual(['Undo (Ctrl+Z)', 'Redo (Ctrl+Y)', 'Note', 'Checklist', 'New container', 'Brain dump', 'Color of selected cards and containers', 'Arrange', 'Clean up', 'Share', 'More']);
    for (const name of ['Note', 'Clean up', 'Share']) await expect(toolbar(page).getByRole('button', { name, exact: true }).locator('.tb-label')).toBeVisible();
    await more(page).click();
    expect(await groups(page)).toEqual([IN_MORE.slice(0, 4), IN_MORE.slice(4, 7), IN_MORE.slice(7, 9), ['Sign out']]);
  });
}

test('the Add buttons show their words down to 881px and only icons at 880px and below', async ({ page }) => {
  await start(page, 881);
  await expect(toolbar(page).getByRole('button', { name: 'Checklist', exact: true }).locator('.tb-label')).toBeVisible();
  await page.setViewportSize({ width: 880, height: 800 });
  const checklist = toolbar(page).getByRole('button', { name: 'Checklist', exact: true });
  await expect(checklist.locator('.tb-label')).toBeHidden();
  await expect(checklist).toHaveAttribute('title', /add a checklist/i);
  await expect(toolbar(page).getByRole('button', { name: 'Color of selected cards and containers' })).toBeVisible();
  await expectFits(page, 880);
});

test('resizing across 1180px moves the folded rows between ⋯ and the full toolbar', async ({ page }) => {
  await start(page, 1024);
  await more(page).click();
  await expect(moreMenu(page).getByRole('button', { name: 'Arrange', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1300, height: 800 });
  await expect(more(page)).toBeVisible();
  await expect(moreMenu(page).getByRole('button', { name: 'Arrange', exact: true })).toHaveCount(0);
  await expect(toolbar(page).getByRole('button', { name: 'Arrange', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(more(page)).toBeVisible();
  // ⋯ stays open across the resize, so shut it before looking for Arrange on the toolbar itself.
  await page.keyboard.press('Escape');
  await expect(moreMenu(page)).toHaveCount(0);
  await expect(toolbar(page).getByRole('button', { name: 'Arrange', exact: true })).toHaveCount(0);
});

test('⋯ opens and closes with a click, outside click and Escape (focus goes back to ⋯)', async ({ page }) => {
  await start(page, 768);
  await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
  await more(page).click();
  await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
  for (const name of ['Arrange', ...IN_MORE.filter((n) => n !== 'Buy me a coffee')]) await expect(moreMenu(page).getByRole('button', { name, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(moreMenu(page)).toHaveCount(0);
  await expect(more(page)).toBeFocused();
  await more(page).click();
  await page.mouse.click(400, 500);
  await expect(moreMenu(page)).toHaveCount(0);
});

test('Arrange from ⋯ works: Snap to grid switches on and off', async ({ page }) => {
  await start(page, 768);
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'Arrange', exact: true }).click();
  const snap = page.getByRole('button', { name: 'Snap to grid' });
  const before = await snap.getAttribute('aria-pressed');
  await snap.click();
  await expect(snap).not.toHaveAttribute('aria-pressed', before!);
  // Escape closes only the Arrange menu first, then ⋯.
  await page.keyboard.press('Escape');
  await expect(snap).toHaveCount(0);
  await expect(moreMenu(page)).toBeVisible();
});

test('Appearance from ⋯ switches Dark mode', async ({ page }) => {
  await start(page, 768);
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'Appearance', exact: true }).click();
  await moreMenu(page).getByRole('button', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('File from ⋯ keeps working: Import file… still gets its file and adds the cards', async ({ page }) => {
  await start(page, 768);
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'File', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Import file…' }).click();
  await (await chooser).setFiles(sample);
  await expect(cards(page).first()).toBeVisible();
  expect(await cards(page).count()).toBeGreaterThan(3);
});

test('Sign out from ⋯ asks, then signs out', async ({ page }) => {
  await start(page, 768);
  // (`?signed-in` shows the button locally; it only says Sign out works on the published site.)
  const said: string[] = [];
  page.on('dialog', (d) => {
    said.push(d.message());
    void d.dismiss();
  });
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'Sign out', exact: true }).click();
  // It asks first (owner request, 2026-11-12); confirming signs out.
  await page.getByRole('alertdialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect.poll(() => said.join()).toContain('Sign out');
});

test('Feedback from ⋯ opens the feedback form and closes ⋯', async ({ page }) => {
  await start(page, 768);
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'Feedback', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /feedback/i })).toBeVisible();
  await expect(moreMenu(page)).toHaveCount(0);
});

test('the Share panel still opens from the toolbar, below the fold', async ({ page }) => {
  await start(page, 768);
  await toolbar(page).getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Share/ })).toBeVisible();
  const p = await box(page.getByRole('dialog', { name: /Share/ }));
  expect(p.x).toBeGreaterThanOrEqual(0);
  expect(p.x + p.width).toBeLessThanOrEqual(768);
});

test('an open side panel doesn’t narrow the toolbar: it still fits at 1200px with the widest panel', async ({ page }) => {
  await start(page, 1200);
  await page.locator('.corner-controls').getByRole('button', { name: 'Journal' }).first().click();
  const h = await box(page.getByRole('separator', { name: 'Resize journal' }));
  await page.mouse.move(h.x + h.width / 2, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(310, h.y + 200, { steps: 6 });
  await page.mouse.up();
  await expectFits(page, 1200);
  expect((await box(toolbar(page))).width).toBe(1200);
});

test('the rows in ⋯ are 40px tall (the phone’s own sheet has 48px rows)', async ({ page }) => {
  await start(page, 768);
  await more(page).click();
  for (const name of ['Arrange', 'File', 'Feedback', 'Appearance', 'Keyboard shortcuts', 'Sign out']) {
    expect((await box(moreMenu(page).getByRole('button', { name, exact: true }))).height, name).toBe(40);
  }
});

test('Sign out from ⋯ closes the menu', async ({ page }) => {
  await start(page, 768);
  page.on('dialog', (d) => void d.dismiss());
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(moreMenu(page)).toHaveCount(0);
});

// Tidy with AI shows in the toolbar only once an AI key is saved (job 377): the toolbar must still fit with it.
async function startWithKey(page: Page, width: number, inSubBoard = false) {
  const name = `Fold${Math.random().toString(36).slice(2, 8)}`;
  await page.addInitScript(
    ([key, who]) => {
      sessionStorage.setItem('note-board:ai-key', key);
      sessionStorage.setItem('note-board:ai-key-user', who);
    },
    ['sk-ant-api03-SECRET-abcd1234', `demo-${name.toLowerCase()}`] as const,
  );
  await page.setViewportSize({ width, height: 800 });
  await page.goto(`/?signed-in&demo-user=${name}`);
  await fontsLoaded(page);
  if (inSubBoard) {
    // A long board name and a sub-board: the path back up takes toolbar room too.
    await page.getByLabel('Board name').fill('A fairly long name for the home board');
    await page.getByRole('button', { name: 'Boards', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Add a sub-board here' }).click();
    await cards(page).first().getByRole('button', { name: 'Open board' }).click();
    await page.getByLabel('Board name').fill('A fairly long sub-board name');
    await page.getByLabel('Board name').blur();
  }
}

for (const [width, sub] of [[1180, false], [1180, true], [1280, false], [1280, true]] as const) {
  test(`with an AI key saved, at ${width}px${sub ? ' inside a sub-board' : ''} the toolbar fits, with Share and ⋯ fully visible`, async ({ page }) => {
    await startWithKey(page, width, sub);
    await expectFits(page, width);
    for (const name of ['More', 'Share', 'Clean up']) {
      const b = await box(toolbar(page).getByRole('button', { name, exact: true }));
      expect(b.x + b.width, `${name} inside the window`).toBeLessThanOrEqual(width);
    }
    // Tidy with AI is on the toolbar (faded: no note is selected).
    await expect(toolbar(page).getByRole('button', { name: 'Tidy with AI' })).toBeVisible();
  });
}

test('with an AI key saved, a folded toolbar (1179px) holds Tidy with AI in ⋯ and still fits', async ({ page }) => {
  await startWithKey(page, 1179);
  await expectFits(page, 1179);
  await expect(toolbar(page).getByRole('button', { name: 'Tidy with AI' })).toHaveCount(0);
  await more(page).click();
  await expect(moreMenu(page).getByRole('button', { name: 'Tidy with AI' })).toBeVisible();
});

test('picking from File shuts ⋯, and the file picked afterwards still comes in (a wide window)', async ({ page }) => {
  await start(page, 1280);
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'File', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Import file…' }).click();
  const picking = await chooser;
  await expect(moreMenu(page)).toHaveCount(0);
  await expect(more(page)).toBeFocused();
  await picking.setFiles(sample);
  await expect(cards(page).first()).toBeVisible();
  expect(await cards(page).count()).toBeGreaterThan(3);
});

test('with File open in ⋯, one click opens Appearance and one more opens Feedback (the rows don’t slide away under the pointer)', async ({ page }) => {
  await start(page, 1280);
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.getByRole('menu', { name: 'File' })).toBeVisible();
  await moreMenu(page).getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(moreMenu(page).getByRole('button', { name: 'Dark mode' })).toBeInViewport();
  await moreMenu(page).getByRole('button', { name: 'Feedback', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Send feedback' })).toBeVisible();
  await expect(moreMenu(page)).toHaveCount(0);
});

for (const [row, opened] of [['Visualizer', 'Visualizer'], ['AI settings', 'AI settings'], ['Keyboard shortcuts', 'Keyboard shortcuts'], ['Feedback', 'Send feedback']]) {
  test(`${row} from ⋯ covers the board; closing it puts focus back on ⋯`, async ({ page }) => {
    await start(page, 1280);
    await more(page).click();
    await moreMenu(page).getByRole('button', { name: row, exact: true }).click();
    await expect(page.getByRole('dialog', { name: opened })).toBeVisible();
    await expect(moreMenu(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: opened })).toHaveCount(0);
    await expect(more(page)).toBeFocused();
  });
}

for (const row of ['Version history', 'Completed']) {
  test(`${row} from ⋯ opens beside the board, and the keyboard is on ⋯ rather than nowhere`, async ({ page }) => {
    await start(page, 1280);
    await more(page).click();
    await moreMenu(page).getByRole('button', { name: row, exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(moreMenu(page)).toHaveCount(0);
    await expect(more(page)).toBeFocused();
  });
}

test('in a low window ⋯ scrolls inside itself, down to Sign out, with File open too', async ({ page }) => {
  await start(page, 1024);
  await page.setViewportSize({ width: 1024, height: 500 });
  await more(page).click();
  await moreMenu(page).getByRole('button', { name: 'File', exact: true }).click();
  const m = await box(moreMenu(page));
  expect(m.y + m.height).toBeLessThanOrEqual(500);
  await expect(page.getByRole('menuitem', { name: 'Delete account…' })).toBeInViewport();
  await moreMenu(page).getByRole('button', { name: 'Sign out', exact: true }).scrollIntoViewIfNeeded();
  await expect(moreMenu(page).getByRole('button', { name: 'Sign out', exact: true })).toBeInViewport();
});

for (const width of [1180, 1440]) {
  test(`the Arrange menu stays inside the window at ${width}px, also with no Share button beside it (code review, 2026-12-31)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await fontsLoaded(page);
    await expect(toolbar(page).getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
    await toolbar(page).getByRole('button', { name: 'Arrange', exact: true }).click();
    const m = await box(page.getByRole('group', { name: 'Arrange' }));
    expect(m.x).toBeGreaterThanOrEqual(0);
    expect(m.x + m.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
