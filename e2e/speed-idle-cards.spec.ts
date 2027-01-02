import { expect, test } from '@playwright/test';
import { clickEmpty, fontsLoaded } from './helpers';

// Speed while dragging and moving around the board: a card nobody is using is painted apart from the others
// (contain: content), so a move doesn't repaint every card. What reaches past its edges still takes a press.
const base = { color: null, collapsed: false, h: null, w: null };
const note = (id: string, x: number) => ({ ...base, id, kind: 'note', text: `${id} note`, x, y: 60 });

test('only a card nobody is using is painted apart', async ({ page }) => {
  await page.goto('/');
  await page.evaluate((b) => localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board: b })), {
    name: 'Idle',
    snap: true,
    cards: { a: note('a', 60), b: note('b', 400) },
    columns: {},
    order: ['a', 'b'],
  });
  await page.reload();
  await fontsLoaded(page);
  const a = page.locator('[data-card-id="a"]');
  const b = page.locator('[data-card-id="b"]');
  await expect(a).toHaveCSS('contain', 'content');
  await a.locator('textarea').click(); // the cursor is in it
  await expect(a).toHaveCSS('contain', 'none');
  await expect(b).toHaveCSS('contain', 'content');
  await clickEmpty(page);
  await expect(a).toHaveCSS('contain', 'content');

});

test.describe('touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('the resize handle of a card nobody is using still takes a finger well outside it', async ({ page }) => {
    await page.goto('/');
    await page.evaluate((b) => localStorage.setItem('note-board:v1', JSON.stringify({ version: 2, board: b })), {
      name: 'Idle',
      snap: true,
      cards: { a: { ...note('a', 60), collapsed: true } },
      columns: {},
      order: ['a'],
    });
    await page.reload();
    await fontsLoaded(page);
    const a = page.locator('[data-card-id="a"]');
    await expect(a).toHaveCSS('contain', 'content');
    // At the far end of the handle's touch area, which the board draws smaller when it is zoomed out.
    const hit = await a.evaluate((card) => {
      const edge = card.querySelector('.resize-edge')!;
      const r = edge.getBoundingClientRect();
      const reach = -parseFloat(getComputedStyle(edge, '::before').right);
      const zoom = r.width / (edge as HTMLElement).offsetWidth;
      return { reach, on: document.elementFromPoint(r.right + (reach - 2) * zoom, r.top + r.height / 3)?.className };
    });
    expect(hit.reach).toBeGreaterThan(20);
    expect(hit.on).toContain('resize-edge');
  });
});
