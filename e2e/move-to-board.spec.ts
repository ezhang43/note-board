import { expect, test, type Browser, type Page } from '@playwright/test';
import { add, arrange, boardPos, box, cards, clickEmpty, columns, dragBy, dragPointer, dragTo, fontsLoaded, freshBoardEachTest, grabPoint, holdAndDrag, togglePanel } from './helpers';

// Move to another board (roadmap #21, owner request 2027-01-02): Move to board in the Arrange menu (on a phone in ⋯) for the
// selected cards and containers, or drop them on a board card. Undo brings them back.

const boardName = (page: Page) => page.getByLabel('Board name');
const boardsMenu = (page: Page) => page.getByRole('menu', { name: 'Boards' });
const noteTexts = (page: Page) => page.getByLabel('Note text');
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Move / });
const choice = (page: Page, name: string | RegExp) => dialog(page).getByRole('menuitem', { name });
const toast = (page: Page) => page.locator('.undo-toast');

async function inBoardsMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'Boards', exact: true }).click();
  await boardsMenu(page).getByRole('menuitem', { name: item }).click();
}

/** A note typed on the open board, left selected (Escape leaves its text box). */
async function note(page: Page, text: string) {
  await add(page, 'Note');
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
}

/** "Home" with a board "Trip" beside it (each on its own), Home open. */
async function homeAndTrip(page: Page) {
  await boardName(page).fill('Home');
  await inBoardsMenu(page, 'New board');
  await boardName(page).fill('Trip');
  await inBoardsMenu(page, 'Home');
  await expect(boardName(page)).toHaveValue('Home');
}

/** "Home" with a board card on it that opens "Trip"; returns that card, nothing selected. */
async function homeWithTripCard(page: Page) {
  await boardName(page).fill('Home');
  await inBoardsMenu(page, 'Add a sub-board here');
  await page.getByRole('button', { name: 'Open board' }).click();
  await boardName(page).fill('Trip');
  await page.getByRole('button', { name: 'Back to Home' }).click();
  await clickEmpty(page);
  return page.locator('[data-kind="board"]');
}

const centre = async (l: ReturnType<typeof cards>) => {
  const b = await box(l);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test.describe('on a computer', () => {
  freshBoardEachTest();

  test('Move to board sends the selected note to the board picked, and it is kept there after a reload', async ({ page }) => {
    await homeAndTrip(page);
    await clickEmpty(page);
    const button = (await arrange(page)).getByRole('button', { name: 'Move to board…' });
    await expect(button).toHaveAttribute('aria-disabled', 'true'); // nothing is selected
    await page.keyboard.press('Escape');

    await note(page, 'Pack the tent');
    await (await arrange(page)).getByRole('button', { name: 'Move to board…' }).click();
    await expect(dialog(page)).toHaveAccessibleName('Move 1 card to…');
    await expect(choice(page, /^Home/)).toHaveAttribute('aria-disabled', 'true');
    await expect(choice(page, /^Home/)).toContainText('This board');
    await expect(choice(page, 'Trip')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(0);
    await expect(toast(page)).toContainText('Moved 1 card to “Trip”');

    await inBoardsMenu(page, 'Trip');
    await expect(noteTexts(page)).toHaveText('Pack the tent');
    await expect(page.locator('[data-card-id]')).toBeInViewport();
    // Ctrl+Z on the board it went to has nothing to take back.
    await page.keyboard.press('Control+z');
    await expect(noteTexts(page)).toHaveText('Pack the tent');

    await page.waitForTimeout(400); // saved a moment after the last change
    await page.reload();
    await expect(noteTexts(page)).toHaveText('Pack the tent');
    await inBoardsMenu(page, 'Home');
    await expect(cards(page)).toHaveCount(0);
  });

  test('Undo on the message puts the note back where it was, and takes it off the other board', async ({ page }) => {
    await homeAndTrip(page);
    await note(page, 'Pack the tent');
    const before = await boardPos(cards(page));
    await (await arrange(page)).getByRole('button', { name: 'Move to board…' }).click();
    await choice(page, 'Trip').click();
    await expect(cards(page)).toHaveCount(0);
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(noteTexts(page)).toHaveText('Pack the tent');
    expect(await boardPos(cards(page))).toEqual(before);
    await inBoardsMenu(page, 'Trip');
    await expect(cards(page)).toHaveCount(0);
  });

  test('a container goes with its cards, together with the other blocks selected', async ({ page }) => {
    await homeAndTrip(page);
    await add(page, 'New container');
    await page.keyboard.press('Escape');
    await add(page, 'Note'); // goes into the selected container
    await page.keyboard.type('Inside');
    await clickEmpty(page);
    await note(page, 'Loose');
    await expect(columns(page).locator('[data-card-id]')).toHaveCount(1);
    await page.keyboard.press('Control+a');
    await (await arrange(page)).getByRole('button', { name: 'Move to board…' }).click();
    await expect(dialog(page)).toHaveAccessibleName(/^Move 1 container and \d cards? to…$/);
    await choice(page, 'Trip').click();
    await expect(columns(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(0);
    await inBoardsMenu(page, 'Trip');
    await expect(columns(page).locator('[data-card-id]')).toHaveCount(1);
    await expect(noteTexts(page)).toHaveText(['Inside', 'Loose']);
  });

  test('the dialog: arrow keys move between the boards that take the cards; Escape, × and a click beside it change nothing', async ({ page }) => {
    await homeAndTrip(page);
    await inBoardsMenu(page, 'New board');
    await boardName(page).fill('Work');
    await inBoardsMenu(page, 'Home');
    await note(page, 'Stay');
    const open = async () => (await arrange(page)).getByRole('button', { name: 'Move to board…' }).click();
    await open();
    // "Home" (this board) first, then "Trip" and "Work", in either order.
    const rows = dialog(page).getByRole('menuitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(2)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused(); // past "Home"
    await page.keyboard.press('Delete'); // never the card behind
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Arrange', exact: true })).toBeFocused();
    await open();
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await open();
    await choice(page, /^Home/).click({ force: true }); // this board: nothing
    await expect(dialog(page)).toBeVisible();
    await page.mouse.click(20, 400);
    await expect(dialog(page)).toHaveCount(0);
    await expect(noteTexts(page)).toHaveText('Stay');
    await expect(page.locator('.card.selected')).toHaveCount(1);
  });

  test('with only one board, the dialog says how to get another', async ({ page }) => {
    await note(page, 'Alone');
    await (await arrange(page)).getByRole('button', { name: 'Move to board…' }).click();
    await expect(dialog(page)).toContainText('This is your only board');
    await expect(dialog(page).getByRole('button', { name: 'Close' })).toBeFocused();
  });

  test('a note dropped on a board card moves into that board; the card is outlined first', async ({ page }) => {
    const trip = await homeWithTripCard(page);
    await note(page, 'Tickets');
    const from = await grabPoint(page.locator('[data-kind="note"]'));
    const to = await centre(trip);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await expect(trip).toHaveClass(/append-target/);
    await page.mouse.up();
    await expect(page.locator('[data-kind="note"]')).toHaveCount(0);
    await expect(toast(page)).toContainText('Moved 1 card to “Trip”');
    await page.keyboard.press('Control+z');
    await expect(noteTexts(page)).toHaveText('Tickets');

    await dragTo(page, page.locator('[data-kind="note"]'), await centre(trip));
    await expect(page.locator('[data-kind="note"]')).toHaveCount(0);
    await trip.getByRole('button', { name: 'Open board' }).click();
    await expect(noteTexts(page)).toHaveText('Tickets');
  });

  test('a board card hidden behind an open panel takes no drop: the note stays on this board', async ({ page }) => {
    const trip = await homeWithTripCard(page);
    await note(page, 'Tickets');
    const ticket = page.locator('[data-kind="note"]');
    await dragBy(page, ticket, 450, 0);
    await togglePanel(page, 'Checklist');
    const panel = await box(page.locator('.checklist-panel'));
    // The board is moved so that the board card is behind the panel.
    const empty = { x: 1000, y: 300 };
    await dragPointer(page, empty, { x: empty.x + panel.x + panel.width / 2 - (await centre(trip)).x, y: empty.y });
    const to = await centre(trip);
    expect(to.x).toBeLessThan(panel.x + panel.width);
    await dragTo(page, ticket, to);
    expect((await box(ticket)).x).toBeLessThan(panel.x + panel.width); // it was dropped there
    await expect(noteTexts(page)).toHaveText('Tickets');
    await expect(page.locator('.undo-toast')).toHaveCount(0);
  });

  test('a container and several selected blocks can be dropped on a board card, a collapsed one too', async ({ page }) => {
    const trip = await homeWithTripCard(page);
    await trip.getByRole('button', { name: 'Collapse card' }).click();
    await clickEmpty(page);
    await add(page, 'New container');
    await clickEmpty(page);
    await note(page, 'One');
    await columns(page).click({ modifiers: ['Shift'], position: { x: 150, y: 90 } });
    await expect(page.locator('.selected')).toHaveCount(2);
    await dragPointer(page, await grabPoint(page.locator('[data-kind="note"]')), await centre(trip));
    await expect(toast(page)).toContainText('Moved 1 container and 1 card to “Trip”');
    await expect(cards(page)).toHaveCount(1);
    await expect(columns(page)).toHaveCount(0);
  });

  test('a board card dropped beside another board card just moves; dropped on it, it goes inside', async ({ page }) => {
    const first = await homeWithTripCard(page);
    await inBoardsMenu(page, 'Add a sub-board here');
    await page.locator('.card.selected').getByRole('button', { name: 'Open board' }).click();
    await boardName(page).fill('Hotels');
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await clickEmpty(page);
    const boards = page.locator('[data-kind="board"]');
    await expect(boards).toHaveCount(2);
    const trip = boards.filter({ hasText: 'Trip' });
    const hotels = boards.filter({ hasText: 'Hotels' });
    await expect(first).toHaveCount(2);
    const t = await box(trip);
    await dragTo(page, hotels, { x: t.x + 20, y: t.y + t.height + 150 });
    await expect(boards).toHaveCount(2);
    await dragTo(page, hotels, await centre(trip));
    await expect(boards).toHaveCount(1);
    await trip.getByRole('button', { name: 'Open board' }).click();
    await expect(boards).toContainText('Hotels');
  });
});

const tag = () => Math.random().toString(36).slice(2, 8);

async function person(browser: Browser, name: string, path = '/') {
  const page = await (await browser.newContext()).newPage();
  const url = new URL(path, 'http://x');
  url.searchParams.set('demo-user', name);
  await page.goto(url.pathname + url.search);
  await fontsLoaded(page);
  return page;
}

test('a board shared with you to view only is listed but faded; one you can edit gets the card for everyone', async ({ browser }) => {
  const alice = await person(browser, `Alice${tag()}`);
  const links: Record<string, string> = {};
  for (const [name, role] of [['Trip', 'view'], ['Work', 'edit']] as const) {
    await inBoardsMenu(alice, 'New board');
    await boardName(alice).fill(name);
    await alice.locator('header.toolbar').getByRole('button', { name: 'Share' }).click();
    const panel = alice.getByRole('dialog', { name: /Share/ });
    await panel.getByRole('button', { name: 'Share this board' }).click();
    const link = panel.getByLabel('Share link');
    await expect(link).toHaveValue(/\?join=/);
    if (role === 'view') {
      await panel.getByRole('button', { name: /^Link role:/ }).click();
      await panel.getByRole('menu', { name: /^Link role/ }).getByRole('menuitemradio', { name: /^Can view/ }).click();
      await panel.getByRole('button', { name: 'Make a view link' }).click();
      await expect(link).toHaveValue(/\?join=/);
    }
    links[name] = (await link.inputValue()).replace(/^https?:\/\/[^/]+/, '');
    await alice.keyboard.press('Escape');
  }
  const ben = `Ben${tag()}`;
  const page = await person(browser, ben, links.Trip);
  await expect(boardName(page)).toHaveValue('Trip');
  const work = new URL(links.Work, 'http://x');
  work.searchParams.set('demo-user', ben);
  await page.goto(work.pathname + work.search);
  await expect(boardName(page)).toHaveValue('Work');

  await inBoardsMenu(page, 'My first board');
  await note(page, 'From Ben');
  await (await arrange(page)).getByRole('button', { name: 'Move to board…' }).click();
  await expect(choice(page, /^Trip/)).toHaveAttribute('aria-disabled', 'true');
  await choice(page, /^Work/).click();
  await expect(cards(page)).toHaveCount(0);
  await expect(noteTexts(alice)).toHaveText('From Ben');
  // Undo takes it off the shared board again, for Alice too.
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(noteTexts(page)).toHaveText('From Ben');
  await expect(cards(alice)).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });
  freshBoardEachTest();

  const bar = (page: Page) => page.getByRole('toolbar', { name: 'Board actions' });

  test('Move to board is in ⋯; the boards open as a sheet with rows big enough to tap', async ({ page }) => {
    await homeAndTrip(page);
    await bar(page).getByRole('button', { name: 'Add' }).tap();
    await page.getByRole('menuitem', { name: 'Note', exact: true }).tap();
    await page.keyboard.type('Milk');
    await bar(page).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Move to board…' }).tap();
    await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
    const sheet = await box(dialog(page));
    expect(sheet.x).toBe(0);
    expect(sheet.y + sheet.height).toBe(800);
    expect((await box(choice(page, 'Trip'))).height).toBeGreaterThanOrEqual(44);
    await choice(page, 'Trip').tap();
    await expect(cards(page)).toHaveCount(0);
    await expect(toast(page)).toContainText('Moved 1 card to “Trip”');
  });

  test('a card held and dragged onto a board card moves into that board', async ({ page }) => {
    const trip = await homeWithTripCard(page);
    await bar(page).getByRole('button', { name: 'Add' }).tap();
    await page.getByRole('menuitem', { name: 'Note', exact: true }).tap();
    await page.keyboard.type('Milk');
    await clickEmpty(page);
    await holdAndDrag(page, await grabPoint(page.locator('[data-kind="note"]')), await centre(trip));
    await expect(page.locator('[data-kind="note"]')).toHaveCount(0);
    await expect(toast(page)).toContainText('Moved 1 card to “Trip”');
  });
});
