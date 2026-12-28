import { expect, type Page } from '@playwright/test';

/**
 * Waits until the page has stopped loading. The About page's clip streams for as long as it plays, so that page
 * would not be quiet for half a minute: once the clip has begun to load, it is let go.
 */
export async function quiet(page: Page) {
  const clip = page.locator('.hero video');
  if (await clip.count()) {
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    await clip.evaluate((v: HTMLVideoElement) => { v.replaceChildren(); v.load(); });
  }
  await page.waitForLoadState('networkidle');
}
