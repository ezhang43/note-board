import { expect, test, type Page } from "@playwright/test";
import { freshBoardEachTest } from "./helpers";

// Ctrl + / Ctrl − / Ctrl 0 in the Checklist panel change its text size, not the board's zoom (owner request, 2026-12-06).

freshBoardEachTest();

const panel = (page: Page) =>
  page.getByRole("complementary", { name: "Checklist", exact: true });
const zoomLabel = (page: Page) =>
  page.getByRole("button", { name: /^Reset zoom/ });
const itemSize = (page: Page) =>
  panel(page)
    .getByLabel("Item text")
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test("Ctrl +/− in the Checklist panel change its text size and leave the board's zoom", async ({
  page,
}) => {
  await page
    .locator(".corner-controls")
    .getByRole("button", { name: "Checklist", exact: true })
    .click();
  await page.keyboard.type("milk");
  await expect(zoomLabel(page)).toHaveText("100%");
  expect(await itemSize(page)).toBeCloseTo(14);

  await page.keyboard.press("Control+=");
  await page.keyboard.press("Control+=");
  await expect(zoomLabel(page)).toHaveText("100%");
  expect(await itemSize(page)).toBeCloseTo(14 * 1.3);
  // A− / A+ is separate: it sizes the board's cards, never the panel.
  await page.getByRole("button", { name: "Larger text" }).click();
  expect(await itemSize(page)).toBeCloseTo(14 * 1.3);
  await page.getByRole("button", { name: "Smaller text" }).click();
  await panel(page).getByLabel("Item text").first().click();

  await page.keyboard.press("Control+-");
  expect(await itemSize(page)).toBeCloseTo(14 * 1.15);
  await expect(zoomLabel(page)).toHaveText("100%");

  // Remembered on this device.
  await page.reload();
  await page
    .locator(".corner-controls")
    .getByRole("button", { name: "Checklist", exact: true })
    .click();
  expect(await itemSize(page)).toBeCloseTo(14 * 1.15);

  // Ctrl+0 there puts it back to Normal.
  await panel(page).getByLabel("Item text").first().click();
  await page.keyboard.press("Control+0");
  expect(await itemSize(page)).toBeCloseTo(14);
  await expect(zoomLabel(page)).toHaveText("100%");

  // Outside the panel the keys still zoom the board.
  await page.mouse.click(1000, 500);
  await page.keyboard.press("Control+=");
  await expect(zoomLabel(page)).not.toHaveText("100%");
  expect(await itemSize(page)).toBeCloseTo(14);
});

test("with items selected in the panel the keys size its text too", async ({
  page,
}) => {
  await page
    .locator(".corner-controls")
    .getByRole("button", { name: "Checklist", exact: true })
    .click();
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+a");
  await expect(panel(page).locator(".todo-item.picked")).toHaveCount(2);
  await page.keyboard.press("Control+=");
  await expect(zoomLabel(page)).toHaveText("100%");
  expect(await itemSize(page)).toBeCloseTo(14 * 1.15);
});

test("on a phone the panel keeps its size", async ({ page }) => {
  await page
    .locator(".corner-controls")
    .getByRole("button", { name: "Checklist", exact: true })
    .click();
  await page.keyboard.type("milk");
  await page.keyboard.press("Control+=");
  await page.keyboard.press("Control+=");
  expect(await itemSize(page)).toBeCloseTo(14 * 1.3);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(panel(page)).toBeVisible();
  // Phone text boxes never draw under 16px; the panel's own step is not applied there.
  expect(await itemSize(page)).toBeCloseTo(16);
});

test("after the panel closes with items selected, the keys zoom the board again", async ({
  page,
}) => {
  await page
    .locator(".corner-controls")
    .getByRole("button", { name: "Checklist", exact: true })
    .click();
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+a");
  await expect(panel(page).locator(".todo-item.picked")).toHaveCount(2);
  await panel(page).getByRole("button", { name: "Close checklist" }).click();
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("Control+=");
  await expect(zoomLabel(page)).not.toHaveText("100%");
  await page
    .locator(".corner-controls")
    .getByRole("button", { name: "Checklist", exact: true })
    .click();
  expect(await itemSize(page)).toBeCloseTo(14);
});
