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

test('Axis labels reflect actual logged readings even after a sharp drop, and ★ New low shows on a week’s first weigh-in', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 9, 20, 12, 0)); // Tue 20 Oct 2026
  await habitsBtn(page).click();

  // Two higher weigh-ins in the previous week so the carried-over EWMA trend sits well above this week's readings.
  for (const [day, val] of [
    ['2026-10-15', '76.0'],
    ['2026-10-17', '75.8'],
    ['2026-10-19', '70.2'], // Monday: sole entry in this week, and strictly a new all-time low!
  ]) {
    await weightCard(page).getByLabel('Date of weight').fill(day);
    await weightCard(page).getByRole('textbox', { name: 'Weight in kg' }).fill(val);
    await weightCard(page).getByRole('button', { name: 'Save weight' }).click();
  }

  // Return to this week (Mon 19 Oct is the single entry so far): ★ New low still appears.
  await weightCard(page).locator('.weight-new-low').waitFor({ state: 'visible' });
  await expect(weightCard(page).locator('.weight-new-low')).toContainText('New low');

  // Add a second weigh-in this week (70.0) so the trend curve draws; side axis labels & aria-label still show 70.0 and 70.2 (actual readings, not carried-over ~73 kg trend).
  await weightCard(page).getByLabel('Date of weight').fill('2026-10-20');
  await weightCard(page).getByRole('textbox', { name: 'Weight in kg' }).fill('70.0');
  await weightCard(page).getByRole('button', { name: 'Save weight' }).click();

  const chart = weightCard(page).locator('.weight-chart');
  await expect(chart).toHaveAttribute('aria-label', /70\.0 to 70\.2 kg/);
  const axisTexts = await chart.locator('.weight-axis text').allTextContents();
  expect(axisTexts).toContain('70.2');
  expect(axisTexts).toContain('70.0');
});
