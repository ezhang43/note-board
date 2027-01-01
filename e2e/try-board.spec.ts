import { expect, test, type Page } from '@playwright/test';

// A board to try before signing in (owner request, 2027-01-02), at ?try: kept in this browser only, apart from any
// account's boards, and offered to the account once after signing in. Here "signing in" is opening the page as a demo person.

const note = (page: Page) => page.locator('.trial-note');
const question = (page: Page) => page.getByRole('alertdialog');
const boards = (page: Page) => page.getByRole('menu', { name: 'Boards' });
const kept = (page: Page, prefix: string) => page.evaluate((p) => Object.keys(localStorage).filter((k) => k.startsWith(p)), prefix);
const who = () => `Try${Math.random().toString(36).slice(2, 8)}`;

async function addNote(page: Page, text: string) {
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('trial:note-board:v1') ?? localStorage.getItem('note-board:v1') ?? '')).toContain(text);
}

test('a board can be tried without an account: it is kept in this browser, apart from boards already on the device', async ({ page }) => {
  // Boards an account left on this device.
  await page.goto('/');
  await addNote(page, 'Alice’s own');
  const alices = await page.evaluate(() => localStorage.getItem('note-board:v1'));

  await page.goto('/?try');
  await expect(page.getByText('Start from a template')).toBeVisible();
  await expect(page.getByText('Alice’s own')).toHaveCount(0);
  await expect(note(page)).toHaveCount(0); // nothing to keep yet
  await addNote(page, 'Milk');
  await expect(note(page)).toContainText('only in this browser');
  // Nothing that needs an account.
  for (const name of ['Share', 'Calendar']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('Milk')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('note-board:v1'))).toBe(alices);
  await page.goto('/');
  await expect(page.getByText('Alice’s own')).toBeVisible();
  await expect(page.getByText('Milk')).toHaveCount(0);
});

test('two tabs on it show the same board, so neither saves over the other', async ({ page, context }) => {
  await page.goto('/?try');
  const other = await context.newPage();
  await other.goto('/?try');
  await addNote(page, 'Milk');
  await expect(other.getByText('Milk')).toBeVisible();
  await addNote(other, 'Bread');
  await expect(page.getByText('Bread')).toBeVisible();
  await expect(page.getByText('Milk')).toBeVisible();
});

test('after signing in it asks once: a yes adds it as a new board and opens it, and it is gone from this browser', async ({ page }) => {
  const name = who();
  await page.goto(`/?demo-user=${name}`);
  await page.getByLabel('Board name').fill('My own home');
  await page.keyboard.press('Enter');
  await page.goto('/?try');
  await addNote(page, 'Milk');

  await page.goto(`/?demo-user=${name}`);
  await expect(question(page)).toContainText('Add the board you tried?');
  await expect(question(page)).toContainText(`${name}’s account`);
  await question(page).getByRole('button', { name: 'Add board' }).click();
  await expect(page.getByLabel('Board name')).toHaveValue('Trial board');
  await expect(page.getByText('Milk')).toBeVisible();
  expect(await kept(page, 'trial:')).toEqual([]);

  // Beside the board already there, which hasn't changed.
  await page.reload();
  await expect(question(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await expect(boards(page)).toContainText('Trial board');
  await boards(page).getByText('My own home').click();
  await expect(page.getByLabel('Board name')).toHaveValue('My own home');
  await expect(page.getByText('Milk')).toHaveCount(0);
});

test('"Not now" leaves it where it is and isn’t asked again; "Sign in to keep it" asks again', async ({ page }) => {
  const name = who();
  await page.goto('/?try');
  await addNote(page, 'Milk');
  await page.goto(`/?demo-user=${name}`);
  await question(page).getByRole('button', { name: 'Not now' }).click();
  await expect(question(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(question(page)).toHaveCount(0);

  await page.goto('/?try');
  await expect(page.getByText('Milk')).toBeVisible();
  await note(page).getByRole('button', { name: 'Sign in to keep it' }).click();
  await expect(page).not.toHaveURL(/try/);
  await page.goto(`/?demo-user=${name}`);
  await expect(question(page)).toBeVisible();
});

test('something written only in a side panel is something to keep too: the note says so, clear of the templates', async ({ page }) => {
  for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 600 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(size);
    await page.goto('/?try');
    await page.evaluate(() => Object.keys(localStorage).forEach((k) => k.startsWith('trial:') && localStorage.removeItem(k)));
    await page.goto('/?try');
    await page.getByRole('button', { name: 'Journal', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Journal' })).toBeVisible();
    await expect(note(page)).toHaveCount(0); // opened, with only today's date in it
    await page.keyboard.type('Hello');
    await expect(note(page)).toBeAttached();
    const b = (await note(page).boundingBox())!;
    expect((await page.locator('.empty-start-inner').boundingBox())!.y, `${size.width}px`).toBeGreaterThanOrEqual(b.y + b.height);
  }
});

test('the person’s own AI key isn’t asked for on a board being tried: its settings aren’t there', async ({ page }) => {
  for (const [url, there] of [['/?try', 0], ['/', 1]] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(url);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await expect(page.getByRole('button', { name: 'File', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'AI settings' })).toHaveCount(there);
  }
});

test('with the browser’s storage full, "Sign in to keep it" says the latest changes would be lost, and stays unless told otherwise', async ({ page }) => {
  await page.goto('/?try');
  await addNote(page, 'Milk');
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await page.keyboard.type('Bread');
  await page.keyboard.press('Escape');
  await note(page).getByRole('button', { name: 'Sign in to keep it' }).click();
  await expect(question(page)).toContainText('Sign in without the latest changes?');
  await question(page).getByRole('button', { name: 'Stay here' }).click();
  await expect(page).toHaveURL(/\?try/);
  await expect(page.getByText('Bread')).toBeVisible();
  await note(page).getByRole('button', { name: 'Sign in to keep it' }).click();
  await question(page).getByRole('button', { name: 'Sign in anyway' }).click();
  await expect(page).not.toHaveURL(/try/);
});

test('on a phone the note fits, is big enough to press, and stays out of the way of Search and the panels', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/?try');
  await page.locator('.tpl-tile, .tpl').first().click();
  await expect(note(page)).toBeVisible();
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 740 });
    const [all, words, button] = await Promise.all([note(page), note(page).locator('span'), note(page).getByRole('button')].map(async (l) => (await l.boundingBox())!));
    expect(all.x).toBeGreaterThanOrEqual(8);
    expect(all.x + all.width).toBeLessThanOrEqual(width - 8);
    expect(words.x).toBeGreaterThanOrEqual(all.x);
    expect(words.x + words.width).toBeLessThanOrEqual(button.x);
    expect(button.x + button.width).toBeLessThanOrEqual(all.x + all.width);
    expect(button.height).toBeGreaterThanOrEqual(44);
  }
  const b = (await note(page).boundingBox())!;
  const atNote = () => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.trial-note'), { x: b.x + 20, y: b.y + b.height / 2 });
  expect(await atNote()).toBe(true);
  await page.getByRole('button', { name: 'Journal', exact: true }).click();
  await expect.poll(atNote).toBe(false);
});
