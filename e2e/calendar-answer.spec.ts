import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

// Answering a Google Calendar invite from its card (owner request, 2027-01-02). The pretend calendar
// (src/calendar/devServer.ts) has one: "Book club" in 2 days, 18:00–19:00, from pat@example.com, not answered yet.

const tag = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
const PINNED = new Date(2026, 10, 15, 12, 0);
const panel = (page: Page) => page.getByRole('complementary', { name: 'Google Calendar' });
const club = (page: Page) => panel(page).getByRole('button', { name: /Book club/ });
const card = (page: Page) => panel(page).getByRole('dialog');
const going = (page: Page) => card(page).getByRole('group', { name: 'Going?' });
const say = (page: Page, name: string) => going(page).getByRole('button', { name, exact: true });
const pressed = (page: Page) => going(page).locator('[aria-pressed="true"]');
const toast = (page: Page) => page.locator('.undo-toast');

async function open(page: Page, phone = false) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(PINNED);
  await page.setExtraHTTPHeaders({ 'x-demo-today': '2026-11-15' });
  await page.goto(`/?demo-user=Rsvp${tag()}`);
  await fontsLoaded(page);
  if (phone) await page.locator('header.toolbar.phone').getByRole('button', { name: 'Calendar', exact: true }).tap();
  else await page.locator('.corner-controls').getByRole('button', { name: 'Google Calendar' }).click();
  await expect(club(page)).toBeVisible();
  return errors;
}

test('an invite is answered Yes, Maybe or No on its card; the organizer is told, and it stays answered', async ({ page }) => {
  const errors = await open(page);
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent.push(`${new URL(r.url()).searchParams.get('sendUpdates')} ${r.postData()}`);
  });
  await expect(club(page)).toHaveAccessibleName('6 – 7pm Book club, read-only, not yet accepted');
  await club(page).click();
  await expect(going(page).getByRole('button')).toHaveText(['Yes', 'Maybe', 'No']);
  await expect(pressed(page)).toHaveCount(0);

  await say(page, 'Yes').click();
  await expect(pressed(page)).toHaveText('Yes');
  await expect(toast(page)).toHaveText(/You replied Yes\s*Undo/);
  await expect(club(page)).toHaveAccessibleName('6 – 7pm Book club, read-only');
  expect(sent).toEqual(['all {"attendeesOmitted":true,"attendees":[{"email":"you@example.com","self":true,"responseStatus":"accepted"}]}']);
  // The card stays, with the other guest still on it, and the answer can be changed.
  await expect(card(page).getByRole('list', { name: 'Guests' })).toHaveText('pat@example.com');
  await say(page, 'No').click();
  await expect(toast(page)).toHaveText(/You replied No\s*Undo/);
  await expect(club(page)).toHaveAccessibleName('6 – 7pm Book club, read-only, declined');

  // Google has it: still there after a reload.
  await page.reload();
  await page.locator('.corner-controls').getByRole('button', { name: 'Google Calendar' }).click();
  await club(page).click();
  await expect(pressed(page)).toHaveText('No');
  await expect(card(page).getByRole('list', { name: 'Guests' })).toHaveText('pat@example.com');
  expect(errors).toEqual([]);
});

test('Undo puts “not answered yet” back; the person’s own event has nothing to answer', async ({ page }) => {
  await open(page);
  await club(page).click();
  await say(page, 'Maybe').click();
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(pressed(page)).toHaveCount(0);
  await expect(club(page)).toHaveAccessibleName(/not yet accepted/);
  await panel(page).getByRole('button', { name: /Lunch with Sam/ }).click();
  await expect(card(page).getByRole('heading', { name: 'Lunch with Sam' })).toBeVisible();
  await expect(going(page)).toHaveCount(0);
});

test('when Google can’t be reached the earlier answer comes back and the message says so', async ({ page }) => {
  await open(page);
  await page.route('**/__calendar/**', (route) => (route.request().method() === 'PATCH' ? route.abort() : route.continue()));
  await club(page).click();
  await say(page, 'Yes').click();
  await expect(toast(page)).toContainText('That change didn’t reach Google Calendar. Try again later.');
  await expect(pressed(page)).toHaveCount(0);
});

test('a repeating invite asks which events; Escape closes only the question; the keyboard stays on the card', async ({ page }) => {
  const at = (h: number) => ({ dateTime: new Date(2026, 10, 18, h).toISOString() });
  const weekly = (id: string, status: string, over = {}) => ({
    id,
    summary: 'Choir',
    organizer: { email: 'pat@example.com' },
    start: at(19),
    end: at(20),
    attendees: [{ email: 'pat@example.com', organizer: true, responseStatus: 'accepted' }, { email: 'you@example.com', self: true, responseStatus: status }],
    ...over,
  });
  let status = 'needsAction';
  const sent: string[] = [];
  await page.route('**/__calendar/**', async (route) => {
    const r = route.request();
    const url = new URL(r.url());
    if (r.method() === 'PATCH') {
      sent.push(url.pathname.split('/').at(-1)!);
      status = r.postDataJSON().attendees[0].responseStatus;
      return route.fulfill({ json: {} });
    }
    if (url.pathname.endsWith('/choir_1')) return route.fulfill({ json: weekly('choir_1', status, { recurringEventId: 'choir' }) });
    if (url.pathname.endsWith('/choir')) return route.fulfill({ json: weekly('choir', status, { recurrence: ['RRULE:FREQ=WEEKLY'] }) });
    const res = await route.fetch();
    const body = await res.json();
    const near = Date.parse(url.searchParams.get('timeMin')!) < Date.parse(at(19).dateTime) && Date.parse(url.searchParams.get('timeMax')!) > Date.parse(at(20).dateTime);
    await route.fulfill({ response: res, json: { ...body, items: [...body.items, ...(near ? [weekly('choir_1', status, { recurringEventId: 'choir' })] : [])] } });
  });
  await open(page);
  await panel(page).getByRole('button', { name: /Choir/ }).click();
  const which = card(page).getByRole('alertdialog', { name: 'Answer for which events?' });
  await say(page, 'Yes').click();
  await expect(which.getByRole('button')).toHaveText(['Cancel', 'Only this event', 'All events in the series']);
  await page.keyboard.press('Escape');
  await expect(which).toHaveCount(0);
  await expect(card(page)).toBeFocused();
  // Enter held down on an answer only opens the question: its auto-repeat never answers it (code review, 2027-01-02).
  await say(page, 'No').focus();
  await page.keyboard.down('Enter');
  await expect(which).toBeVisible();
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(which).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(which).toHaveCount(0);
  expect(sent).toEqual([]);

  await say(page, 'Yes').click();
  await which.getByRole('button', { name: 'All events in the series' }).click();
  await expect(toast(page)).toContainText('You replied Yes');
  await expect(pressed(page)).toHaveText('Yes');
  await expect(card(page)).toBeFocused();
  expect(sent).toEqual(['choir']);

  await say(page, 'No').click();
  await which.getByRole('button', { name: 'Only this event' }).click();
  await expect(toast(page)).toContainText('You replied No');
  expect(sent).toEqual(['choir', 'choir_1']);
  // A fetch for the weeks around may still be on its way through the route above.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the three answers are easy to tap and fit the sheet', async ({ page }) => {
    await open(page, true);
    await club(page).tap();
    for (const name of ['Yes', 'Maybe', 'No']) {
      const box = (await say(page, name).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await say(page, 'Maybe').tap();
    await expect(pressed(page)).toHaveText('Maybe');
  });
});
