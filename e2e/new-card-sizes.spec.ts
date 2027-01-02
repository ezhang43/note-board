import { expect, test } from '@playwright/test';
import { add, box, columns, emptySpot, freshBoardEachTest, looseCards } from './helpers';

// Comfortable starting sizes (owner request, 2027-01-02): new notes and checklists are 320 wide, a new
// checklist at least 160 tall, a new container 320 wide and at least 260 tall, and templates use the same.

freshBoardEachTest();

const size = async (l: Parameters<typeof box>[0]) => l.evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }));

test('a new checklist, note and container start at a comfortable size, and keep it after a reload', async ({ page }) => {
  await add(page, 'Checklist');
  expect((await size(looseCards(page).first())).w).toBe(320);
  expect((await size(looseCards(page).first())).h).toBeGreaterThanOrEqual(160);
  await page.keyboard.press('Escape');
  const p = await emptySpot(page);
  await page.mouse.dblclick(p.x + 60, p.y - 300);
  await expect(looseCards(page)).toHaveCount(2);
  expect((await size(looseCards(page).nth(1))).w).toBe(320);
  await add(page, 'New container');
  const col = await size(columns(page).first());
  expect(col.w).toBe(320);
  expect(col.h).toBeGreaterThanOrEqual(260);
  await page.waitForTimeout(600);
  await page.reload();
  expect((await size(looseCards(page).first())).w).toBe(320);
  expect((await size(columns(page).first())).w).toBe(320);
});

test("a template's containers are the new width", async ({ page }) => {
  await page.locator('.empty-start').getByRole('button', { name: /^Weekly plan/ }).click();
  await expect(columns(page)).toHaveCount(4);
  expect((await size(columns(page).first())).w).toBe(320);
});
