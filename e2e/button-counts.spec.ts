import { expect, test, type Page } from '@playwright/test';
import { openFile, openShortcuts } from './helpers';

// Job 379 (owner picks, 2026-12-04): anonymous button-use counts sent to GoatCounter on the published site only.

/** Starts the real capture-phase listener in the page as if on the published address, with a fake GoatCounter. */
async function enablePublishedCounts(page: Page) {
  await page.evaluate(async (modPath: string) => {
    const mod = (await import(modPath)) as typeof import('../src/buttonCounts');
    const calls: unknown[] = [];
    (window as unknown as Record<string, unknown>).__gcCalls = calls;
    (window as unknown as Record<string, unknown>).goatcounter = {
      count: (ev: unknown) => calls.push(ev),
    };
    mod.startButtonCounts({
      dev: false,
      location: { hostname: 'ezhang43.github.io', pathname: '/note-board/' },
      doc: document,
      win: window,
    });
  }, '/src/buttonCounts.ts');
}

test('in dev, pressing Note or typing in a note sends nothing even if window.goatcounter exists', async ({ page }) => {
  await page.addInitScript(() => {
    const calls: unknown[] = [];
    (window as unknown as Record<string, unknown>).__gcCalls = calls;
    (window as unknown as Record<string, unknown>).goatcounter = {
      count: (ev: unknown) => calls.push(ev),
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();

  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Note text' });
  await box.fill('My private note text');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: 'Fit to screen', exact: true }).click();

  const calls = await page.evaluate(() => (window as unknown as { __gcCalls: unknown[] }).__gcCalls);
  expect(calls).toEqual([]);
});

test('on the published site, pressing Note sends only the Note event and typing or clicking card text sends nothing', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await enablePublishedCounts(page);

  const getCalls = () => page.evaluate(() => (window as unknown as { __gcCalls: Array<{ path: string; title?: string; event: boolean }> }).__gcCalls);

  // Pressing Note sends exactly one event for Note.
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  expect(await getCalls()).toEqual([{ path: 'Note', title: 'Note', event: true }]);

  // Typing in the note, clicking inside the note card, and clicking a non-allowlisted button send nothing.
  const box = page.getByRole('textbox', { name: 'Note text' });
  await box.fill('Secret diary entry about groceries');
  await box.click();
  await page.getByRole('button', { name: 'Collapse card' }).click();
  await openShortcuts(page);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Zoom in' }).click();

  // (Opening ⋯, where Keyboard shortcuts is, is counted; the row itself isn't.)
  expect((await getCalls()).map((c) => c.path)).toEqual(['Note', 'More']);

  // Other main buttons (desktop toolbar, dock, More menu) send only their allowlisted canonical names.
  await page.getByRole('button', { name: 'Checklist', exact: true }).first().click();
  await page.getByRole('button', { name: 'New container', exact: true }).click();
  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await openFile(page);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Focus timer', exact: true }).click();
  await page.getByRole('button', { name: 'Fit to screen', exact: true }).click();
  await page.locator('.dock-tools').getByRole('button', { name: 'Checklist', exact: true }).click();

  const paths = (await getCalls()).map((c) => c.path);
  expect(paths).toEqual([
    'Note',
    'More',
    'Checklist',
    'Container',
    'Arrange',
    'More',
    'File',
    'Search',
    'Timer',
    'Fit to screen',
    'Checklist panel',
  ]);
  expect(JSON.stringify(await getCalls())).not.toContain('Secret diary');
});

test('on a phone, the More sheet tiles send their allowlisted names and non-allowlisted controls send nothing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await enablePublishedCounts(page);

  const getPaths = () =>
    page.evaluate(() => (window as unknown as { __gcCalls: Array<{ path: string }> }).__gcCalls.map((c) => c.path));

  await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.phone-tiles').getByRole('button', { name: 'Version history' }).click();
  await page.getByRole('button', { name: 'Close version history' }).click();

  await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.phone-tiles').getByRole('button', { name: 'Completed' }).click();
  await page.getByRole('button', { name: 'Close completed' }).click();

  await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).click();
  await page.locator('.phone-tiles').getByRole('button', { name: 'Search' }).click();

  expect(await getPaths()).toEqual(['More', 'Version history', 'More', 'Completed', 'More', 'Search']);
});

test('the Privacy page says in plain words that pressing main buttons sends only the button name to GoatCounter', async ({ page }) => {
  await page.goto('/privacy/');
  const section = page.locator('details:has(h2:text("Counting visits"))');
  await section.locator('summary').click();
  await expect(section).toContainText('GoatCounter');
  await expect(section).toContainText(/main button/i);
  await expect(section).toContainText(/button.?s name/i);
  await expect(section).toContainText('no cookies');
  await expect(section).toContainText(/published site/i);
});
