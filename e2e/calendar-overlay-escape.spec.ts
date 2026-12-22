import { expect, test, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

// Two calendar fixes from the 2026-11-29 code review:
// 1. A drag while an "All events" series save is on its way leaves the busy form open, so Google's answer shows in it.
// 2. The Month hover preview's Escape does not swallow an Escape typed in the calendar search.

const tag = () => Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (d: Date) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const PINNED = new Date(2026, 10, 15, 12, 0);
const dayOffset = (n: number) => new Date(PINNED.getFullYear(), PINNED.getMonth(), PINNED.getDate() + n);

async function openAs(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(PINNED);
  await page.setExtraHTTPHeaders({ 'x-demo-today': key(PINNED) });
  await page.goto(`/?demo-user=Esc${tag()}`);
  await fontsLoaded(page);
  await page.locator('.corner-controls').getByRole('button', { name: 'Google Calendar' }).click();
  return errors;
}

const panel = (page: Page) => page.getByRole('complementary', { name: 'Google Calendar' });
const dayRegion = (page: Page, n: number) => panel(page).getByRole('region', { name: label(dayOffset(n)) });

test('a drag while an All events series save is on its way leaves the busy form open, and Google’s refusal shows in it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await openAs(page);
  await expect(panel(page).locator('[aria-busy="true"]')).toHaveCount(0);
  // Hold Google's answer to the series change.
  const waiting: (() => void)[] = [];
  await page.route('**/__calendar/**', (route) =>
    route.request().method() === 'PATCH'
      ? new Promise<void>((done) => waiting.push(() => done(void route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":{"code":403}}' }))))
      : route.continue(),
  );
  await dayRegion(page, 0).getByRole('button', { name: '9 – 9:15am Team stand-up' }).click();
  await panel(page).getByRole('dialog').getByRole('button', { name: 'Edit event' }).click();
  const form = panel(page).getByRole('form');
  await form.getByLabel('Title').fill('Team sync');
  await form.getByRole('button', { name: 'Save' }).click();
  await panel(page).getByRole('alertdialog').getByRole('button', { name: 'All events in the series' }).click();
  await expect(form.getByRole('button', { name: 'Saving…' })).toBeVisible();

  // Drag another event onto tomorrow while the form waits.
  const chip = dayRegion(page, 0).getByRole('button', { name: '10 – 11am Dentist' });
  const a = (await chip.boundingBox())!;
  const b = (await dayRegion(page, 1).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(form).toBeVisible();
  await expect(dayRegion(page, 0).getByRole('button', { name: '10 – 11am Dentist' })).toBeVisible();

  // Google refuses: the note shows in the form, which is still open.
  await expect.poll(() => waiting.length).toBeGreaterThan(0);
  waiting.shift()!();
  await expect(form.getByRole('status').filter({ hasText: /Google Calendar/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Escape typed in the calendar search closes the search, even with a Month hover preview showing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await openAs(page);
  await panel(page).getByRole('button', { name: 'Month', exact: true }).click();
  await panel(page).getByRole('button', { name: 'Search events' }).click();
  const input = panel(page).getByRole('searchbox', { name: 'Search events' });
  await expect(input).toBeFocused();
  const chip = panel(page).getByRole('grid').getByRole('gridcell', { name: new RegExp(`^${label(PINNED)}`) }).locator('.cal-chip').first();
  await chip.hover();
  await expect(page.locator('.cal-hover-preview[role="tooltip"]')).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const [name, size] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`changing an event: Delete is at the left, Save and Cancel at the right (${name} width)`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = await openAs(page);
    await dayRegion(page, 0).getByRole('button', { name: '10 – 11am Dentist' }).click();
    await panel(page).getByRole('dialog').getByRole('button', { name: 'Edit event' }).click();
    await page.setViewportSize(size);
    const form = panel(page).getByRole('form');
    const row = form.locator('.cal-actions');
    // Reading (and Tab) order matches what is seen.
    await expect(row.getByRole('button')).toHaveText(['Delete', 'Save', 'Cancel']);
    // Polled: the overlay grows as it opens.
    await expect(async () => {
      const box = async (n: string) => (await row.getByRole('button', { name: n }).boundingBox())!;
      const [r, del, save, cancel] = [(await row.boundingBox())!, await box('Delete'), await box('Save'), await box('Cancel')];
      expect(Math.abs(del.x - r.x)).toBeLessThan(1);
      expect(Math.abs(cancel.x + cancel.width - (r.x + r.width))).toBeLessThan(1);
      expect(save.x - (del.x + del.width)).toBeGreaterThan(20);
    }).toPass({ timeout: 5000 });
    expect(errors).toEqual([]);
  });
}
