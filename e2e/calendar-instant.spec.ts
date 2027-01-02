import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

// The calendar opens with its events already there (owner request, 2027-01-02), even the first time in a new
// session: they are fetched as the app opens when that needs no Google window.

const tag = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
const PINNED = new Date(2026, 10, 15, 12, 0);
const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const button = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Google Calendar' });
const dentist = (page: Page) => page.getByRole('complementary', { name: 'Google Calendar' }).getByRole('button', { name: /Dentist/ });

const isList = (url: URL) => url.pathname.endsWith('/calendars/primary/events');

test('a new session shows the events on the first click, without waiting for Google', async ({ page, context }) => {
  const name = `Instant${tag()}`;
  await page.clock.setFixedTime(PINNED);
  await page.setExtraHTTPHeaders({ 'x-demo-today': key(PINNED) });
  // Connected once before.
  await page.goto(`/?demo-user=${name}&demo-helper=on`);
  await fontsLoaded(page);
  await button(page).click();
  await expect(dentist(page)).toBeVisible();

  // A new session: nothing kept in the browser's memory, and the hour's access gone.
  const again = await context.newPage();
  await again.clock.setFixedTime(PINNED);
  await again.setExtraHTTPHeaders({ 'x-demo-today': key(PINNED) });
  await page.evaluate(() => localStorage.removeItem('note-board:calendar-access'));
  await page.close();
  const fetched = again.waitForResponse((r) => isList(new URL(r.url())));
  await again.goto(`/?demo-user=${name}&demo-helper=on`);
  await fontsLoaded(again);
  await (await fetched).finished();
  // From now on Google never answers: what shows must already be here.
  await again.route(isList, () => {});
  await button(again).click();
  await expect(dentist(again)).toBeVisible({ timeout: 2000 });
  await expect(again.getByText('Loading…')).toHaveCount(0);

  // Closed and opened again: still at once.
  await button(again).click();
  await button(again).click();
  await expect(dentist(again)).toBeVisible({ timeout: 2000 });
});

test('a saved copy shows first, and an event deleted in Google Calendar since then goes', async ({ page }) => {
  const name = `Instant${tag()}`;
  await page.clock.setFixedTime(PINNED);
  await page.setExtraHTTPHeaders({ 'x-demo-today': key(PINNED) });
  await page.goto(`/?demo-user=${name}`);
  await fontsLoaded(page);
  await button(page).click();
  await expect(dentist(page)).toBeVisible();

  // Deleted in Google Calendar itself, not through the app.
  const uid = await page.evaluate(() => JSON.parse(localStorage.getItem('note-board:calendar-events')!).user as string);
  const gone = await page.request.delete('/__calendar/calendar/v3/calendars/primary/events/dentist', { headers: { Authorization: `Bearer ${uid}` } });
  expect(gone.ok()).toBe(true);

  // Google is slow to answer: the copy shows, and can't be changed meanwhile.
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route(isList, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await fontsLoaded(page);
  await button(page).click();
  await expect(dentist(page)).toBeVisible({ timeout: 2000 });
  await expect(dentist(page)).toHaveAttribute('aria-busy', 'true');
  answer();
  await expect(dentist(page)).toHaveCount(0);
});
