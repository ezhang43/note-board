import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

// Calendar usability check (owner request, 2027-01-03): the Save button in reach on a phone, the Undo message
// off the open card, plain words when Google can't be reached or hasn't answered, and no dead controls in search.

const tag = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
const PINNED = new Date(2026, 10, 18, 12, 0);
const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isList = (url: URL) => url.pathname.endsWith('/calendars/primary/events');
const panel = (page: Page) => page.locator('.side-panel');
const event = (page: Page, name: RegExp) => panel(page).getByRole('button', { name }).first();

async function open(page: Page, phone = false) {
  await page.clock.setFixedTime(PINNED);
  await page.setExtraHTTPHeaders({ 'x-demo-today': key(PINNED) });
  await page.goto(`/?demo-user=Use${tag()}`);
  await fontsLoaded(page);
  await page.getByRole('button', { name: phone ? 'Calendar' : 'Google Calendar', exact: true }).click();
  await expect(event(page, /Dentist/)).toBeVisible();
}

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe('on a phone', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

  test('Save and Delete are on screen as soon as the change form opens', async ({ page }) => {
    await open(page, true);
    await event(page, /Dentist/).click();
    await page.getByRole('button', { name: 'Edit event' }).click();
    const form = page.getByRole('form', { name: 'Change event' });
    await expect(form.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
    await expect(form.getByRole('button', { name: 'Delete' })).toBeInViewport({ ratio: 1 });
  });

  test('what is wrong shows beside Save', async ({ page }) => {
    await open(page, true);
    await event(page, /Dentist/).click();
    await page.getByRole('button', { name: 'Edit event' }).click();
    const form = page.getByRole('form', { name: 'Change event' });
    await form.getByLabel('End date').fill('2026-11-01');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form.locator('.cal-error')).toBeInViewport({ ratio: 1 });
  });

  test('the Undo message stays off the open card', async ({ page }) => {
    await open(page, true);
    await event(page, /Dentist/).click();
    await page.getByRole('button', { name: 'Delete event' }).click();
    const toast = page.locator('.undo-toast');
    await expect(toast).toBeVisible();
    await event(page, /Book club/).click();
    const card = page.locator('.cal-card');
    await expect(card).toBeVisible();
    await expect(toast).toBeVisible();
    await expect.poll(async () => overlaps((await toast.boundingBox())!, (await card.boundingBox())!)).toBe(false);
  });
});

test('Google Calendar out of reach says so, not that it isn’t connected', async ({ page }) => {
  await page.route(isList, (r) => r.abort());
  await page.goto(`/?demo-user=Use${tag()}`);
  await fontsLoaded(page);
  await page.getByRole('button', { name: 'Google Calendar' }).click();
  await expect(panel(page).getByText('Couldn’t reach Google Calendar. Try again later.')).toBeVisible();
});

test('a card opened before Google has answered says why it can’t be changed yet', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Google Calendar', exact: true }).click();
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route(isList, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Google Calendar', exact: true }).click();
  await event(page, /Dentist/).click();
  const waiting = page.locator('.cal-card').getByText('You can change this once Google Calendar answers.');
  await expect(waiting).toBeVisible();
  answer();
  await expect(waiting).toHaveCount(0);
});

test('searching leaves no week, month or arrow buttons that would do nothing', async ({ page }) => {
  await open(page);
  await panel(page).getByRole('button', { name: 'Search events' }).click();
  await page.keyboard.type('Dent');
  await expect(panel(page).getByRole('button', { name: 'Next week' })).toBeHidden();
  await expect(panel(page).getByRole('button', { name: 'Month', exact: true })).toBeHidden();
  await panel(page).getByRole('button', { name: 'Close search' }).click();
  await expect(panel(page).getByRole('button', { name: 'Next week' })).toBeVisible();
});
