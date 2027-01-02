import { expect, test, type Page } from '@playwright/test';
import { add, box, clickEmpty, fontsLoaded, more, openFile, toggleHistory } from './helpers';

// Focus timer (Pomodoro), owner request 2026-10-06: a toolbar button opens a side panel with a
// 25 / 5 / 15 minute timer that keeps running when the panel is closed and across a reload.

type Spy = { chimes: number; loudest: number; notes: string[]; asked: number; hidden: boolean };

test.beforeEach(async ({ page }) => {
  // Count chimes and notifications instead of playing or showing them; `hidden` stands for the tab being behind another.
  await page.addInitScript(() => {
    const spy: Spy = { chimes: 0, loudest: 0, notes: [], asked: 0, hidden: false };
    (window as unknown as { spy: Spy }).spy = spy;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor() {
        super();
        spy.chimes++;
        spy.loudest = 0;
      }
      createGain() {
        const gain = super.createGain();
        const ramp = gain.gain.linearRampToValueAtTime.bind(gain.gain);
        gain.gain.linearRampToValueAtTime = (value, at) => ((spy.loudest = Math.max(spy.loudest, value)), ramp(value, at));
        return gain;
      }
    } as typeof AudioContext;
    Object.defineProperty(Document.prototype, 'hidden', { get: () => spy.hidden });
    class FakeNotification {
      static permission = 'default';
      static requestPermission() {
        spy.asked++;
        FakeNotification.permission = 'granted';
        return Promise.resolve('granted');
      }
      constructor(title: string) {
        spy.notes.push(title);
      }
    }
    (window as unknown as { Notification: unknown }).Notification = FakeNotification;
  });
  // The clock stands still, moving only when a test moves it, so the times shown are exact.
  await page.clock.install({ time: new Date('2026-10-06T09:00:00') });
  await page.clock.pauseAt(new Date('2026-10-06T09:00:01'));
  await page.goto('/');
  await page.evaluate(() => (localStorage.clear(), localStorage.setItem('note-board:tour-done', '1')));
  await page.reload();
  await fontsLoaded(page);
});

// The toolbar is full at 1280px, so its button is by the zoom control.
const button = (page: Page) => page.locator('.corner-controls').getByRole('button', { name: /^Focus timer/ });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Focus timer' });
const spy = (page: Page) => page.evaluate(() => (window as unknown as { spy: Spy }).spy);

test('start a focus round, see the time on its button with the panel closed; it counts on past 0:00 until the break', async ({ page }) => {
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole('timer')).toHaveText('25:00');
  await expect(panel(page).getByText('Focus · Round 1 of 4')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Start' }).click();
  expect((await spy(page)).asked).toBe(1); // asked once, on the first Start

  await page.clock.fastForward('06:18');
  await expect(panel(page).getByRole('timer')).toHaveText('18:42');
  // Closing the panel leaves it running; the button shows the time left.
  await panel(page).getByRole('button', { name: 'Close focus timer' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page)).toHaveText('18:42');

  // The round ends while the tab is behind another: a chime and a notification.
  await page.evaluate(() => ((window as unknown as { spy: Spy }).spy.hidden = true));
  await page.clock.fastForward('18:42');
  const after = await spy(page);
  expect(after.chimes).toBe(1);
  expect(after.notes).toEqual(['Focus round done']);
  await page.evaluate(() => ((window as unknown as { spy: Spy }).spy.hidden = false));

  // It keeps counting, up now, on its button and in the panel (owner request, 2027-01-02).
  await expect(button(page)).toHaveText('+00:00');
  await page.clock.fastForward('02:10');
  await expect(button(page)).toHaveText('+02:10');
  await expect(button(page)).toHaveAccessibleName('Focus timer, 02:10 past 0:00');
  await button(page).click();
  await expect(panel(page).getByText('Focus done · Round 1 of 4')).toBeVisible();
  await expect(panel(page).getByRole('timer', { name: 'Time past 0:00' })).toHaveText('+02:10');
  await expect(panel(page).getByRole('button', { name: 'Skip' })).toHaveCount(0); // Take a break does that
  expect((await spy(page)).chimes).toBe(1); // no second chime

  // A reload keeps it counting; the break starts as soon as it is taken.
  await page.reload();
  await expect(button(page)).toHaveText('+02:10');
  await button(page).click();
  await panel(page).getByRole('button', { name: 'Take a break' }).click();
  await expect(panel(page).getByText('Short break · Round 1 of 4')).toBeVisible();
  await expect(panel(page).getByRole('timer')).toHaveText('05:00');
  await expect(panel(page).getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('pause, reset and skip', async ({ page }) => {
  await button(page).click();
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await page.clock.fastForward('02:00');
  await panel(page).getByRole('button', { name: 'Pause' }).click();
  await page.clock.fastForward('05:00');
  await expect(panel(page).getByRole('timer')).toHaveText('23:00');
  await panel(page).getByRole('button', { name: 'Reset' }).click();
  await expect(panel(page).getByRole('timer')).toHaveText('25:00');
  await panel(page).getByRole('button', { name: 'Skip' }).click();
  await expect(panel(page).getByText('Short break · Round 1 of 4')).toBeVisible();
  expect((await spy(page)).chimes).toBe(0); // skipping doesn't chime
});

test('+5 min makes this round longer, before and after 0:00', async ({ page }) => {
  await button(page).click();
  const timer = panel(page).getByRole('timer');
  const more = panel(page).getByRole('button', { name: '+5 min' });
  await more.click();
  await expect(timer).toHaveText('30:00');
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await page.clock.fastForward('10:00');
  await more.click();
  await expect(timer).toHaveText('25:00');
  await page.clock.fastForward('26:00');
  await expect(timer).toHaveText('+01:00');
  await more.click();
  await expect(timer).toHaveText('05:00');
  await expect(panel(page).getByText('Focus · Round 1 of 4')).toBeVisible();
  await page.clock.fastForward('05:00');
  await expect(timer).toHaveText('+00:00');
  expect((await spy(page)).chimes).toBe(2);
  await panel(page).getByRole('button', { name: 'Reset' }).click();
  await expect(timer).toHaveText('25:00'); // the length itself never changed
  // Faded when the round would get longer than 120 minutes.
  await panel(page).getByLabel('Focus (minutes)').fill('118');
  await expect(more).toBeDisabled();
  await expect(more).toHaveCSS('opacity', '0.4');
});

test('the chime volume: moving it plays the chime, and it is remembered', async ({ page }) => {
  await button(page).click();
  const volume = panel(page).getByRole('slider', { name: 'Chime volume' });
  await expect(volume).toHaveValue('50');
  await volume.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(volume).toHaveValue('70');
  await page.clock.runFor(1000);
  const loud = await spy(page);
  expect(loud.chimes).toBe(1); // once it rests, not at every step
  await volume.fill('10');
  await page.clock.runFor(1000);
  const quiet = await spy(page);
  expect(quiet.chimes).toBe(2);
  expect(quiet.loudest).toBeGreaterThan(0);
  expect(quiet.loudest).toBeLessThan(loud.loudest / 4);

  // The round's own chime is as loud as the slider says.
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await page.clock.fastForward('25:00');
  expect(await spy(page)).toMatchObject({ chimes: 3, loudest: quiet.loudest });
  await page.reload();
  await button(page).click();
  await expect(volume).toHaveValue('10');
  // Without a chime there is no volume to set.
  await panel(page).getByRole('checkbox', { name: 'Chime when a round ends' }).uncheck();
  await expect(volume).toBeDisabled();
});

test('Escape and the arrow keys on the volume: closes the panel, and never moves the selected note', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('Plan');
  await page.keyboard.press('Escape');
  const before = await box(page.locator('.card.selected'));
  await button(page).click();
  const volume = panel(page).getByRole('slider', { name: 'Chime volume' });
  await volume.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(volume).toHaveValue('40');
  await page.keyboard.press('Delete');
  expect(await box(page.locator('.card.selected'))).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
});

test('with keep counting off the break is set up at 0:00; a chime only, no notification, while the tab is in front; muted means no chime', async ({ page }) => {
  await button(page).click();
  await panel(page).getByRole('checkbox', { name: 'Keep counting past 0:00' }).uncheck();
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await page.clock.fastForward('25:00');
  expect(await spy(page)).toMatchObject({ chimes: 1, notes: [] });
  await expect(panel(page).getByText('Short break · Round 1 of 4')).toBeVisible();
  await expect(panel(page).getByRole('timer')).toHaveText('05:00'); // waiting for Start

  await panel(page).getByRole('checkbox', { name: 'Chime when a round ends' }).uncheck();
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await page.clock.fastForward('05:00');
  expect((await spy(page)).chimes).toBe(1);
  await expect(panel(page).getByText('Focus · Round 2 of 4')).toBeVisible();
});

test('the lengths and mute are remembered on this device, and a running timer survives a reload', async ({ page }) => {
  await button(page).click();
  await panel(page).getByLabel('Focus (minutes)').fill('40');
  await panel(page).getByRole('checkbox', { name: 'Chime when a round ends' }).uncheck();
  await expect(panel(page).getByRole('timer')).toHaveText('40:00');
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await page.clock.fastForward('10:00');
  await page.reload();
  await expect(button(page)).toHaveText('30:00');
  await button(page).click();
  await expect(panel(page).getByLabel('Focus (minutes)')).toHaveValue('40');
  await expect(panel(page).getByRole('checkbox', { name: 'Chime when a round ends' })).not.toBeChecked();
});

test('it shares the right-hand spot with Version history: one at a time; Escape closes it', async ({ page }) => {
  await button(page).click();
  await toggleHistory(page);
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Version history' })).toBeVisible();
  await button(page).click();
  await expect(page.getByRole('complementary', { name: 'Version history' })).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  // Escape while typing in a card only leaves the text box.
  await add(page, 'Note');
  await page.keyboard.type('Plan');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeVisible();
  // Escape with the shortcuts list open over it closes only the list.
  await clickEmpty(page);
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  // Escape on a "Delete …?" question only cancels the question.
  await clickEmpty(page);
  await add(page, 'Checklist');
  await page.keyboard.type('milk');
  await page.locator('.card.selected').getByRole('checkbox', { name: 'Done' }).click();
  await clickEmpty(page);
  await page.keyboard.press('Control+Shift+Backspace');
  const question = page.getByRole('alertdialog', { name: 'Delete completed items?' });
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
});

test('Escape that closes a toolbar menu or the Color menu leaves the panel open', async ({ page }) => {
  await button(page).click();
  await expect(panel(page)).toBeVisible();
  await openFile(page);
  const menu = page.getByRole('menu', { name: 'File' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await (await more(page)).getByRole('button', { name: 'Appearance' }).click();
  const look = page.getByRole('group', { name: 'Appearance' });
  await expect(look).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(look).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'More' })).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await page.locator('header.toolbar').getByRole('button', { name: 'Color of selected cards and containers' }).click();
  await expect(page.locator('.colour-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.colour-menu')).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
});

test('undo leaves the timer alone', async ({ page }) => {
  await add(page, 'Note');
  await page.keyboard.type('Plan');
  await clickEmpty(page);
  await button(page).click();
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Note text')).toHaveValue('');
  await expect(panel(page).getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(panel(page).getByRole('timer')).toHaveText('25:00');
});

test('its button sits by the zoom control, right of Search, and widens to show the time', async ({ page }) => {
  const search = await box(page.locator('.corner-controls').getByRole('button', { name: 'Search', exact: true }));
  const idle = await box(button(page));
  expect(Math.abs(idle.y - search.y)).toBeLessThan(4);
  expect(idle.x).toBeGreaterThan(search.x);
  await button(page).click();
  await panel(page).getByRole('button', { name: 'Start' }).click();
  await panel(page).getByRole('button', { name: 'Close focus timer' }).click();
  await expect(button(page)).toHaveText('25:00');
  expect((await box(button(page))).width).toBeGreaterThanOrEqual(idle.width - 1); // never cut short
});

test.describe('on a phone-sized screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the focus timer is in the ⋯ menu, showing the time left while it runs', async ({ page }) => {
    const more = () => page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true });
    await more().tap();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Focus timer/ }).tap();
    await expect(panel(page)).toBeVisible();
    await panel(page).getByRole('button', { name: 'Start' }).tap();
    await page.clock.fastForward('01:00');
    await panel(page).getByRole('button', { name: 'Close focus timer' }).tap();
    await more().tap();
    const row = page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: /^Focus timer/ });
    await expect(row).toContainText('24:00');
    await page.clock.fastForward('27:00');
    await expect(row).toContainText('+03:00');
    await row.tap();
    // Every button fits the screen, and the volume is as tall as a finger needs.
    for (const name of ['Take a break', '+5 min', 'Reset']) {
      const b = await box(panel(page).getByRole('button', { name }));
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(390);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
    expect((await box(panel(page).getByRole('slider', { name: 'Chime volume' }))).height).toBeGreaterThanOrEqual(44);
  });
});
