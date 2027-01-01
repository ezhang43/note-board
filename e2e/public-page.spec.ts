import { expect, test, type Browser, type Page } from '@playwright/test';
import { box, fontsLoaded } from './helpers';

// Publish a board as a public read-only page (job 378, H10):
// - Owner publishes from SharePanel, gets an unlisted link.
// - Signed-out browser opens the link and sees the board read-only, with `noindex` (meta + header) and no analytics/sign-in prompt.
// - Live edits by the owner appear on the open public page.
// - Sub-boards stay private (no name, no contents, doesn't open) unless published themselves.
// - Unpublish turns the link off at once (both live and on fresh opens) with "This page isn’t published."
// - Non-owners (collaborators on a shared board) cannot publish or unpublish.

const tag = () => Math.random().toString(36).slice(2, 8);

async function person(browser: Browser, name: string, path = '/') {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const url = new URL(path, 'http://x');
  url.searchParams.set('demo-user', name);
  await page.goto(url.pathname + url.search);
  await fontsLoaded(page);
  return Object.assign(page, { errors });
}

async function signedOutVisitor(browser: Browser, link: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const path = link.replace(/^https?:\/\/[^/]+/, '');
  const response = await page.goto(path);
  await fontsLoaded(page);
  return Object.assign(page, { errors, response });
}

const boardName = (page: Page) => page.getByLabel('Board name');
const toolbar = (page: Page) => page.locator('header.toolbar');
const panel = (page: Page) => page.getByRole('dialog', { name: /Share/ });
const noteTexts = (page: Page) => page.getByLabel('Note text');

async function openShare(page: Page) {
  if (!(await panel(page).isVisible())) await toolbar(page).getByRole('button', { name: 'Share' }).click();
  await expect(panel(page)).toBeVisible();
}

test('publish a board, view signed-out read-only with live updates and noindex, then unpublish', async ({ browser }) => {
  const t = tag();
  const alice = await person(browser, `Alice${t}`);

  // Alice creates a board with a note and a checklist.
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();
  await boardName(alice).fill('Public Notes');
  await toolbar(alice).getByRole('button', { name: 'Note', exact: true }).click();
  await alice.keyboard.type('Hello world');
  await toolbar(alice).getByRole('button', { name: 'Checklist', exact: true }).click();
  await alice.keyboard.type('Packing');
  await alice.keyboard.press('Enter');
  await alice.keyboard.type('Compass');

  // Alice opens Share and publishes as a page.
  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
  const pubLinkBox = panel(alice).getByLabel('Public page link');
  await expect(pubLinkBox).toHaveValue(/\/p\/\?id=/);
  const pubLink = await pubLinkBox.inputValue();

  // Open the link in a second, completely signed-out browser context.
  const viewer = await signedOutVisitor(browser, pubLink);

  // noindex meta tag AND X-Robots-Tag response header are set.
  const robotsMeta = await viewer.locator('meta[name="robots"]').getAttribute('content');
  expect(robotsMeta).toMatch(/noindex/i);
  const robotsHeader = viewer.response?.headers()['x-robots-tag'] ?? '';
  expect(robotsHeader).toMatch(/noindex/i);

  // No sign-in prompt and no analytics script.
  await expect(viewer.getByRole('button', { name: /Sign in/i })).toHaveCount(0);
  await expect(viewer.locator('script[src*="goatcounter"], script[src*="gc.zgo.at"]')).toHaveCount(0);

  // The board renders read-only: note and checklist visible, no editing buttons.
  await expect(viewer.getByRole('heading', { name: 'Public Notes' })).toBeVisible({ timeout: 8000 });
  const viewerNote = noteTexts(viewer);
  await expect(viewerNote).toHaveValue('Hello world');
  await expect(viewerNote).not.toBeEditable();
  await expect(viewer.getByRole('checkbox', { name: 'Done: Compass' })).toBeDisabled();
  for (const name of ['Note', 'Checklist', 'New container', 'Undo (Ctrl+Z)', 'Redo (Ctrl+Y)', 'Share', 'Boards']) {
    await expect(viewer.getByRole('button', { name, exact: true })).toHaveCount(0);
  }

  // Typing, Delete, Ctrl+V change nothing; dragging a card pans the canvas instead.
  await viewerNote.click();
  await viewer.keyboard.type('MUTATE');
  await expect(viewerNote).toHaveValue('Hello world');
  const card = viewer.locator('.card', { has: viewerNote });
  const before = await box(card);
  const pan = await viewer.getByTestId('canvas').getAttribute('data-pan-x');
  await viewer.mouse.move(before.x + before.width / 2, before.y + 8);
  await viewer.mouse.down();
  await viewer.mouse.move(before.x + before.width / 2 + 80, before.y + 40, { steps: 5 });
  await viewer.mouse.up();
  await expect(viewer.getByTestId('canvas')).not.toHaveAttribute('data-pan-x', pan!);

  // Owner makes a live edit -> open public page updates automatically!
  await noteTexts(alice).click();
  await alice.keyboard.press('End');
  await alice.keyboard.type(' — live edit');
  await expect(viewerNote).toHaveValue('Hello world — live edit', { timeout: 8000 });

  // Owner unpublishes -> open public page immediately switches to "This page isn’t published."
  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Unpublish' }).click();
  await expect(panel(alice).getByRole('button', { name: 'Publish as a page' })).toBeVisible({ timeout: 8000 });
  await expect(viewer.getByText('This page isn’t published.')).toBeVisible({ timeout: 8000 });
  await expect(viewer.getByText('Hello world')).toHaveCount(0);

  // Opening the old link in a fresh signed-out browser also shows "This page isn’t published."
  const fresh = await signedOutVisitor(browser, pubLink);
  await expect(fresh.getByText('This page isn’t published.')).toBeVisible({ timeout: 8000 });
  await expect(fresh.getByText('Hello world')).toHaveCount(0);

  expect([...alice.errors, ...viewer.errors, ...fresh.errors]).toEqual([]);
});

test('sub-boards stay private unless published themselves, and leak no name or contents', async ({ browser }) => {
  const t = tag();
  const alice = await person(browser, `Alice${t}`);

  // Alice creates a parent board with a private sub-board inside it.
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();
  await boardName(alice).fill('Main Board');
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'Add a sub-board here' }).click();
  await alice.getByRole('button', { name: 'Open board' }).click();
  await boardName(alice).fill('Secret Vault');
  await toolbar(alice).getByRole('button', { name: 'Note', exact: true }).click();
  await alice.keyboard.type('Top secret password');

  // Go back to Main Board and publish it.
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'Main Board' }).click();
  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
  const pubLink = await panel(alice).getByLabel('Public page link').inputValue();

  // Signed-out viewer opens Main Board: sub-board name and contents must NEVER appear or open.
  const viewer = await signedOutVisitor(browser, pubLink);
  await expect(viewer.getByRole('heading', { name: 'Main Board' })).toBeVisible({ timeout: 8000 });
  const boardCard = viewer.locator('.card[data-kind="board"]');
  await expect(boardCard).toBeVisible();
  await expect(boardCard).toContainText('Private board');
  await expect(boardCard).toContainText('Not published');
  await expect(boardCard.getByRole('button', { name: 'Open board' })).toHaveCount(0);
  await expect(boardCard.getByRole('link', { name: 'Open board' })).toHaveCount(0);
  await expect(viewer.locator('body')).not.toContainText('Secret Vault');
  await expect(viewer.locator('body')).not.toContainText('Top secret password');

  // Search on All boards finds the page's own board by name, and nothing of the private one (owner request, 2027-01-02).
  await viewer.keyboard.press('Control+f');
  const search = viewer.getByRole('search');
  await search.getByRole('button', { name: 'All boards' }).click();
  await search.getByRole('searchbox').fill('secret');
  await expect(search.getByRole('status')).toHaveText('No matches');
  await search.getByRole('searchbox').fill('main');
  await expect(search.getByRole('status')).toHaveText('1 of 1 · in the board name');
  await expect(viewer.getByRole('heading', { name: 'Main Board' }).locator('mark.find-mark.current')).toHaveText('Main');
  await search.getByRole('button', { name: 'Close search' }).click();

  // Double-clicking the private sub-board card does not open it.
  await boardCard.dblclick();
  await expect(viewer.getByRole('heading', { name: 'Main Board' })).toBeVisible();
  await expect(viewer.locator('body')).not.toContainText('Top secret password');

  // When Alice publishes the sub-board itself, the board card on Main Board now links to it.
  await alice.getByRole('button', { name: 'Open board' }).click();
  await expect(boardName(alice)).toHaveValue('Secret Vault');
  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
  await expect(panel(alice).getByLabel('Public page link')).toHaveValue(/\/p\/\?id=/);

  await expect(boardCard).toContainText('Secret Vault', { timeout: 8000 });
  const openLink = boardCard.getByRole('link', { name: 'Open board' });
  await expect(openLink).toBeVisible();
  await openLink.click();
  await expect(viewer.getByRole('heading', { name: 'Secret Vault' })).toBeVisible({ timeout: 8000 });
  await expect(noteTexts(viewer)).toHaveValue('Top secret password');

  // When Alice unpublishes the sub-board, that page stops working at once.
  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Unpublish' }).click();
  await expect(viewer.getByText('This page isn’t published.')).toBeVisible({ timeout: 8000 });

  expect([...alice.errors, ...viewer.errors]).toEqual([]);
});

test('only the board owner sees Publish as a page (a shared collaborator cannot publish or unpublish)', async ({ browser }) => {
  const t = tag();
  const alice = await person(browser, `Alice${t}`);
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();
  await boardName(alice).fill('Shared Board');
  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Share this board' }).click();
  const joinLink = await panel(alice).getByLabel('Share link').inputValue();
  const joinPath = joinLink.replace(/^https?:\/\/[^/]+/, '');

  const bob = await person(browser, `Bob${t}`, joinPath);
  await expect(boardName(bob)).toHaveValue('Shared Board', { timeout: 8000 });
  await openShare(bob);
  await expect(panel(bob).getByRole('button', { name: 'Publish as a page' })).toHaveCount(0);
  await expect(panel(bob).getByRole('button', { name: 'Unpublish' })).toHaveCount(0);

  expect([...alice.errors, ...bob.errors]).toEqual([]);
});

test('a link card containing a ?join= share link is redacted to Private link on the public page', async ({ browser }) => {
  const t = tag();
  const alice = await person(browser, `Alice${t}`);

  // Alice creates a board and puts a ?join= share link card on it via clipboard paste or Add link.
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();
  await boardName(alice).fill('Link Safety');
  await alice.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'https://ezhang43.github.io/note-board/?join=s123456789012.secretkey9876543210');
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  });
  await expect(alice.locator('.card[data-kind="link"]')).toBeVisible({ timeout: 8000 });

  await openShare(alice);
  await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
  const pubLink = await panel(alice).getByLabel('Public page link').inputValue();

  const viewer = await signedOutVisitor(browser, pubLink);
  await expect(viewer.getByRole('heading', { name: 'Link Safety' })).toBeVisible({ timeout: 8000 });
  const linkCard = viewer.locator('.card[data-kind="link"]');
  await expect(linkCard).toBeVisible();
  await expect(linkCard).toContainText('Private link');
  await expect(viewer.locator('body')).not.toContainText('secretkey9876543210');
  await expect(linkCard.locator('a')).toHaveCount(0);

  expect([...alice.errors, ...viewer.errors]).toEqual([]);
});
