import { expect, test, type Browser, type Page } from '@playwright/test';
import { fontsLoaded } from './helpers';

const tag = () => Math.random().toString(36).slice(2, 8);

async function demoUser(browser: Browser, name: string, viewport?: { width: number; height: number }, mobile = false) {
  const context = await browser.newContext(
    mobile ? { viewport: viewport ?? { width: 390, height: 844 }, hasTouch: true, isMobile: true } : viewport ? { viewport } : {},
  );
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

test('Share panel toggles offline SVG QR codes keyed by URL, closes on role switch, fits laptop viewports, and makes zero external requests', async ({ browser }) => {
  // Short laptop height (650px) verifies .share-panel stays bounded & scrollable when a QR code opens.
  const alice = await demoUser(browser, `QrAlice${tag()}`, { width: 1366, height: 650 });

  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();

  await toolbar(alice).getByRole('button', { name: 'Share' }).click();
  await expect(panel(alice)).toBeVisible();

  // 1. Collaboration share link QR code.
  await panel(alice).getByRole('button', { name: 'Share this board' }).click();
  await expect(panel(alice).getByLabel('Share link')).toBeVisible();

  const beforeRequests = alice.externalUrls.length;
  const inviteQrBtn = panel(alice).getByRole('button', { name: 'Invite QR code' });
  await inviteQrBtn.click();
  await expect(inviteQrBtn).toHaveAttribute('aria-expanded', 'true');

  const editQrImg = panel(alice).getByRole('img', { name: 'QR code for Can edit invite link' });
  await expect(editQrImg).toBeVisible();
  await expect(panel(alice).locator('.share-qr-caption')).toHaveText('Scan with a phone camera · Can edit');
  const editPath = await editQrImg.locator('path').getAttribute('d');
  expect(editPath?.startsWith('M')).toBe(true);

  // Switching to Can view and creating a view link keeps QR closed until clicked again (never flashes a different role's QR unasked!).
  await panel(alice).getByRole('button', { name: /Link role:/ }).click();
  await panel(alice).getByRole('menuitemradio', { name: /Can view/ }).click();
  await expect(panel(alice).locator('.share-qr')).toHaveCount(0);
  await panel(alice).getByRole('button', { name: 'Make a view link' }).click();
  await expect(panel(alice).locator('.share-qr')).toHaveCount(0);
  await inviteQrBtn.click();
  const viewQrImg = panel(alice).getByRole('img', { name: 'QR code for Can view invite link' });
  await expect(viewQrImg).toBeVisible();
  const viewPath = await viewQrImg.locator('path').getAttribute('d');
  expect(viewPath).not.toBe(editPath);

  // Switching back to Can edit MUST NOT show the secret edit invite QR unasked.
  await panel(alice).getByRole('button', { name: /Link role:/ }).click();
  await panel(alice).getByRole('menuitemradio', { name: /Can edit/ }).click();
  await expect(panel(alice).locator('.share-qr')).toHaveCount(0);
  await expect(inviteQrBtn).toHaveAttribute('aria-expanded', 'false');

  // 2. Public page QR code stays inside the scrollable panel on a 650px laptop viewport.
  await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
  await expect(panel(alice).getByLabel('Public page link')).toBeVisible();
  const pubQrBtn = panel(alice).getByRole('button', { name: 'Public page QR code' });
  await pubQrBtn.click();
  await expect(pubQrBtn).toHaveAttribute('aria-expanded', 'true');

  const pubQrImg = panel(alice).getByRole('img', { name: 'QR code for public page' });
  await expect(pubQrImg).toBeVisible();
  const panelBox = await panel(alice).boundingBox();
  expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(650);

  // Unpublish button remains reachable via scroll inside the panel.
  const unpub = panel(alice).getByRole('button', { name: 'Unpublish' });
  await unpub.scrollIntoViewIfNeeded();
  await unpub.click();
  await expect(panel(alice).locator('.share-qr')).toHaveCount(0);

  // Turning share links off closes an open invite QR cleanly.
  await inviteQrBtn.click();
  await expect(editQrImg).toBeVisible();
  await panel(alice).getByRole('button', { name: 'Turn links off' }).click();
  await expect(panel(alice).locator('.share-qr')).toHaveCount(0);

  // Zero external requests were triggered while generating QR codes.
  expect(alice.externalUrls.slice(beforeRequests)).toEqual([]);
  await alice.context().close();
});

test('on a phone, Share panel QR code button is at least 44×44px and opens the inline QR cleanly', async ({ browser }) => {
  const alice = await demoUser(browser, `QrPhone${tag()}`, { width: 390, height: 844 }, true);
  // Open ⋯ -> Share on home board -> Make a board to share -> Share this board.
  await alice.getByRole('button', { name: 'More' }).tap();
  await alice.getByRole('button', { name: 'Share', exact: true }).tap();
  await panel(alice).getByRole('button', { name: 'Make a board to share' }).tap();
  await panel(alice).getByRole('button', { name: 'Share this board' }).tap();

  const btn = panel(alice).getByRole('button', { name: 'Invite QR code' });
  await expect(btn).toBeVisible();
  const r = await btn.boundingBox();
  expect(r!.width).toBeGreaterThanOrEqual(44);
  expect(r!.height).toBeGreaterThanOrEqual(44);
  await btn.tap();
  await expect(panel(alice).getByRole('img', { name: 'QR code for Can edit invite link' })).toBeVisible();
  await alice.context().close();
});
