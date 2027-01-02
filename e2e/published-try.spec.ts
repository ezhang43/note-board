import { expect, test, type Page } from '@playwright/test';
import { cspGuard, violations } from './csp-guard';

// Trying a board before signing in (owner request, 2027-01-02) on the published build: the way in from the sign-in
// screen, no sign-in or sync code on the page, and the way back to keep it.

const googleButton = (page: Page) => page.getByRole('button', { name: 'Sign in with Google' });

test('the sign-in screen offers a board to try, which opens without an account and asks Google and Firebase for nothing', async ({ page }) => {
  await cspGuard(page);
  await page.goto('./');
  await expect(googleButton(page)).toBeVisible();
  const scripts: Promise<string>[] = [];
  const asked: string[] = [];
  await page.getByRole('link', { name: 'Try it without signing in' }).click();
  page.on('request', (r) => asked.push(r.url()));
  page.on('response', (r) => void (/\.js$/.test(new URL(r.url()).pathname) && scripts.push(r.text().catch(() => ''))));
  await page.reload();
  await expect(page.getByText('Start from a template')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(scripts.length).toBeGreaterThan(0);
  expect((await Promise.all(scripts)).some((js) => js.includes('identitytoolkit.googleapis.com')), 'Firebase sign-in').toBe(false);
  expect(asked.filter((u) => !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u) && new URL(u).hostname !== 'localhost')).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('"Sign in to keep it" goes to the sign-in screen, which says so, and the board is still there to go back to', async ({ page }) => {
  await page.goto('./?try');
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await page.keyboard.type('Milk');
  await page.getByRole('button', { name: 'Sign in to keep it' }).click();
  await expect(googleButton(page)).toBeVisible();
  await expect(page).toHaveURL(/\/note-board\/$/);
  await expect(page.getByText('Sign in to keep the board you tried.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to the board you tried' }).click();
  await expect(page.getByText('Milk')).toBeVisible();
});

test('the sign-in screen only promises to keep a board it will ask about', async ({ page }) => {
  await page.goto('./?try');
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await page.keyboard.type('Milk');
  await expect(page.getByRole('button', { name: 'Sign in to keep it' })).toBeVisible();
  await page.goto('./');
  await expect(page.getByText('Sign in to keep the board you tried.')).toBeVisible();
  // Saved by a newer version: still there to go back to, but nothing to keep.
  await page.goto('./?try');
  await page.evaluate(() => localStorage.setItem('trial:note-board:v1', JSON.stringify({ version: 99 })));
  await page.goto('./');
  await expect(page.getByRole('link', { name: 'Back to the board you tried' })).toBeVisible();
  await expect(page.getByText('Sign in to keep the board you tried.')).toHaveCount(0);
});

test('a share or copy link’s sign-in screen doesn’t offer a board to try', async ({ page }) => {
  for (const link of [`./?copy=${'a'.repeat(24)}`, `./?join=${'a'.repeat(20)}.${'b'.repeat(24)}`]) {
    await page.goto(link);
    await expect(googleButton(page)).toBeVisible();
    await expect(page.getByText(/shared with you|copy this public board/)).toBeVisible();
    await expect(page.getByRole('link', { name: /Try it|you tried/ })).toHaveCount(0);
  }
});

test('the About page’s "Try it without signing in" opens it', async ({ page }) => {
  await page.goto('about/');
  await page.getByRole('link', { name: 'Try it without signing in' }).click();
  await expect(page).toHaveURL(/\/note-board\/\?try$/);
  await expect(page.getByText('Start from a template')).toBeVisible();
});

test('a board to try whose code can’t be downloaded says so, with a way to try again, instead of a blank page', async ({ page }) => {
  await page.route(/TrialApp-.*\.js$/, (r) => r.abort());
  await page.goto('./?try');
  await expect(page.getByText('Your board couldn’t be loaded.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0); // nobody is signed in
  await page.unroute(/TrialApp-.*\.js$/);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Start from a template')).toBeVisible();
});

test('a board being tried opens without internet after one visit', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', "Playwright's WebKit can't fake offline past a service worker");
  await page.goto('./?try');
  await expect(page.getByText('Start from a template')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('busyants-v6')).keys()).length)).toBeGreaterThan(2);
  await page.reload();
  await expect(page.getByText('Start from a template')).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Start from a template')).toBeVisible();
  await context.setOffline(false);
});
