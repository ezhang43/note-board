import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

const tag = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (d: Date) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;

const PINNED = new Date(2026, 10, 15, 12, 0);
const daysFromToday = (n: number) => new Date(PINNED.getFullYear(), PINNED.getMonth(), PINNED.getDate() + n);

async function openCalendar(page: Page) {
  await page.clock.setFixedTime(PINNED);
  await page.setExtraHTTPHeaders({ 'x-demo-today': key(PINNED) });
  await page.goto(`/?demo-user=Gap${tag()}`);
  await fontsLoaded(page);
  await page.locator('.corner-controls').getByRole('button', { name: 'Google Calendar' }).click();
  await expect(page.getByRole('complementary', { name: 'Google Calendar' })).toBeVisible();
}

const panel = (page: Page) => page.getByRole('complementary', { name: 'Google Calendar' });
const day = (page: Page, d: Date) => panel(page).getByRole('region', { name: label(d) });
const form = (page: Page) => panel(page).getByRole('form');

test('Week view shows clickable free-time gaps between timed events and pre-fills Quick-Add with the gap window', async ({ page }) => {
  await openCalendar(page);
  const today = day(page, PINNED);

  // Demo calendar has Team stand-up (9:00–9:15am) and Dentist (10:00–11:00am) today -> 45m free gap.
  const gap = today.getByRole('button', { name: /45m free/ });
  await expect(gap).toBeVisible();
  await gap.click();

  await expect(form(page)).toBeVisible();
  await expect(form(page).getByLabel('Start time')).toHaveValue('9:15 AM');
  await expect(form(page).getByLabel('End time')).toHaveValue('10:00 AM');

  // Saving creates the event inside that exact window and removes the now-filled gap.
  await page.keyboard.type('Coffee catch-up');
  await form(page).getByRole('button', { name: 'Save' }).click();
  await expect(form(page)).toHaveCount(0);
  await expect(today.getByRole('button', { name: /9:15 – 10am Coffee catch-up/ })).toBeVisible();
  await expect(today.getByRole('button', { name: /45m free/ })).toHaveCount(0);
});

test('past days do not show clickable free-time gap clutter', async ({ page }) => {
  await openCalendar(page);
  const yesterday = day(page, daysFromToday(-1));
  await expect(yesterday.locator('.cal-gap')).toHaveCount(0);
});
