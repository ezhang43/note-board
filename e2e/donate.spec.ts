import { expect, test } from '@playwright/test';
import { freshBoardEachTest, more } from './helpers';

// Owner request 2026-10-05: a Buy Me a Coffee button for BusyAnts. A row in ⋯ More since 2026-12-31 (it was at the bottom right).

freshBoardEachTest();

const PAGE = 'https://buymeacoffee.com/ezcookie';

test('Buy me a coffee in ⋯ opens the Buy Me a Coffee page in a new tab and shuts the menu', async ({ page, context }) => {
  await context.route(`${PAGE}*`, (route) => route.fulfill({ contentType: 'text/html', body: 'coffee' }));
  await expect(page.getByRole('link', { name: 'Buy me a coffee' })).toHaveCount(0);
  const menu = await more(page);
  const link = menu.getByRole('link', { name: 'Buy me a coffee' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', PAGE);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const [tab] = await Promise.all([context.waitForEvent('page'), link.click()]);
  expect(tab.url()).toBe(PAGE);
  await expect(menu).toHaveCount(0);
});

test.describe('on a phone-sized screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the coffee link is in the ⋯ menu', async ({ page }) => {
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    const link = page.getByRole('dialog', { name: 'More' }).getByRole('link', { name: 'Buy me a coffee' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', PAGE);
    await expect(link).toHaveAttribute('target', '_blank');
  });
});
