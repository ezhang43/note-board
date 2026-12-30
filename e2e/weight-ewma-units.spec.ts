import { expect, test, type Page } from '@playwright/test';
import { freshBoardEachTest } from './helpers';

freshBoardEachTest();

const habitsBtn = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: 'Habits' });
const weightCard = (page: Page) => page.getByRole('complementary', { name: 'Habits' }).locator('.weight');

test('Weight card plots EWMA trend curve, vertical stems, weekly trend velocity, and ★ New low badge', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 9, 22, 12, 0)); // Thu 22 Oct 2026
  await habitsBtn(page).click();

  // Log 4 weigh-ins across the week, including an upward bounce on day 3 followed by a new low on day 4.
  const entries: [string, string][] = [
    ['2026-10-19', '73.2'],
    ['2026-10-20', '72.9'],
    ['2026-10-21', '73.5'], // water-weight spike
    ['2026-10-22', '72.4'], // new low
  ];
  for (const [day, val] of entries) {
    await weightCard(page).getByLabel('Date of weight').fill(day);
    await weightCard(page).getByRole('textbox', { name: 'Weight in kg' }).fill(val);
    await weightCard(page).getByRole('button', { name: 'Save weight' }).click();
  }

  // Raw points + vertical stems + smooth EWMA trend polyline all render on the chart.
  await expect(weightCard(page).locator('.weight-point')).toHaveCount(4);
  await expect(weightCard(page).locator('.weight-stem')).toHaveCount(4);
  await expect(weightCard(page).locator('.weight-trend-line')).toHaveCount(1);

  // Trend summary shows smoothed trend weight, weekly rate, and ★ New low badge.
  await expect(weightCard(page).locator('.weight-trend-meta')).toContainText(/Trend \d+\.\d kg/);
  await expect(weightCard(page).locator('.weight-trend-meta')).toContainText(/kg\/wk/);
  await expect(weightCard(page).locator('.weight-new-low')).toContainText('New low');
});

test('Weight kg | lbs toggle converts display and accepts lbs entry while storing canonical kg across reloads', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 9, 22, 12, 0));
  await habitsBtn(page).click();

  // Enter in kg first.
  await weightCard(page).getByRole('textbox', { name: 'Weight in kg' }).fill('72.4');
  await weightCard(page).getByRole('button', { name: 'Save weight' }).click();
  await expect(weightCard(page).locator('.weight-num')).toHaveText('72.4 kg');

  // Toggle to lbs -> display converts cleanly to 159.6 lbs and remembers preference across reload.
  await weightCard(page).getByRole('button', { name: 'lbs', exact: true }).click();
  await expect(weightCard(page).locator('.weight-num')).toHaveText('159.6 lbs');
  await expect(weightCard(page).getByRole('textbox', { name: 'Weight in lbs' })).toBeVisible();

  // Log a new weigh-in in lbs (158.7 lbs ≈ 72.0 kg).
  await weightCard(page).getByRole('textbox', { name: 'Weight in lbs' }).fill('158.7');
  await weightCard(page).getByRole('button', { name: 'Save weight' }).click();
  await expect(weightCard(page).locator('.weight-num')).toHaveText('158.7 lbs');

  // Reload remembers lbs preference, and toggling back to kg shows canonical 72.0 kg.
  await page.reload();
  await habitsBtn(page).click();
  await expect(weightCard(page).getByRole('button', { name: 'lbs', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(weightCard(page).locator('.weight-num')).toHaveText('158.7 lbs');

  await weightCard(page).getByRole('button', { name: 'kg', exact: true }).click();
  await expect(weightCard(page).locator('.weight-num')).toHaveText('72.0 kg');
});
