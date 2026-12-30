import { expect, test, type Browser, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

const tag = () => Math.random().toString(36).slice(2, 8);

async function demoUser(browser: Browser, name: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const externalUrls: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (/^https?:\/\//.test(url) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
      externalUrls.push(url);
    }
  });
  await page.goto(`/?demo-user=${name}`);
  await fontsLoaded(page);
  return Object.assign(page, { externalUrls });
}

const toolbar = (page: Page) => page.locator('header.toolbar');
const panel = (page: Page) => page.getByRole('dialog', { name: /Share/ });

test('Share panel toggles offline SVG QR codes for share links and public pages with zero external requests', async ({ browser }) => {
  const alice = await demoUser(browser, `QrAlice${tag()}`);

  // Create a non-home board so both collaboration sharing and public publishing are available.
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();

  await toolbar(alice).getByRole('button', { name: 'Share' }).click();
  await expect(panel(alice)).toBeVisible();

  // 1. Collaboration share link QR code.
  await panel(alice).getByRole('button', { name: 'Share this board' }).click();
  await expect(panel(alice).getByLabel('Share link')).toBeVisible();

  const beforeRequests = alice.externalUrls.length;
  await panel(alice).getByRole('button', { name: 'Show invite QR code' }).click();
  await expect(panel(alice).getByRole('button', { name: 'Hide invite QR code' })).toHaveAttribute('aria-expanded', 'true');

  const shareQrRegion = panel(alice).getByRole('region', { name: 'QR code for invite' });
  await expect(shareQrRegion).toBeVisible();
  await expect(shareQrRegion).toContainText('Scan with a phone camera · Can edit');
  const editPath = await shareQrRegion.locator('svg path').getAttribute('d');
  expect(editPath?.startsWith('M')).toBe(true);

  // Switching to a role with a newly generated link updates the QR matrix and role caption.
  await panel(alice).getByRole('button', { name: /Link role:/ }).click();
  await panel(alice).getByRole('menuitemradio', { name: /Can view/ }).click();
  await expect(shareQrRegion).toHaveCount(0); // no view link yet
  await panel(alice).getByRole('button', { name: 'Make a view link' }).click();
  await expect(shareQrRegion).toBeVisible();
  await expect(shareQrRegion).toContainText('Scan with a phone camera · Can view');
  const viewPath = await shareQrRegion.locator('svg path').getAttribute('d');
  expect(viewPath).not.toBe(editPath);

  // 2. Public page QR code (replaces open share QR so only one shows at a time).
  await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
  await expect(panel(alice).getByLabel('Public page link')).toBeVisible();
  await panel(alice).getByRole('button', { name: 'Show public QR code' }).click();

  await expect(shareQrRegion).toHaveCount(0);
  const pubQrRegion = panel(alice).getByRole('region', { name: 'QR code for public page' });
  await expect(pubQrRegion).toBeVisible();
  await expect(pubQrRegion).toContainText('Scan with a phone camera · Public page');
  const pubPath = await pubQrRegion.locator('svg path').getAttribute('d');
  expect(pubPath?.startsWith('M')).toBe(true);

  // Unpublishing hides the QR code cleanly.
  await panel(alice).getByRole('button', { name: 'Unpublish' }).click();
  await expect(pubQrRegion).toHaveCount(0);

  // Turning share links off hides share QR cleanly.
  await panel(alice).getByRole('button', { name: 'Show invite QR code' }).click();
  await expect(shareQrRegion).toBeVisible();
  await panel(alice).getByRole('button', { name: 'Turn links off' }).click();
  await expect(shareQrRegion).toHaveCount(0);

  // Zero external requests were triggered while generating QR codes.
  expect(alice.externalUrls.slice(beforeRequests)).toEqual([]);
  await alice.context().close();
});
