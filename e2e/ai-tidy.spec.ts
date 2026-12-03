import { expect, test, type Page, type Route } from '@playwright/test';
import { cspGuard, violations } from './csp-guard';
import { add, clickEmpty, fontsLoaded, freshBoardEachTest, toggleHistory } from './helpers';

// "Tidy with AI" on board note cards (job 377): Anthropic is never reached here; a stand-in answers.

const KEY = 'sk-ant-api03-SECRET-abcd1234';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'POST',
};
const tag = () => Math.random().toString(36).slice(2, 8);

const tidyDialog = (page: Page) => page.getByRole('dialog', { name: 'Tidy with AI' });
const aiSettingsDialog = (page: Page) => page.getByRole('dialog', { name: 'AI settings' });

async function saveKey(page: Page) {
  await page.locator('header.toolbar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'AI settings', exact: true }).click();
  const settings = aiSettingsDialog(page);
  await settings.getByLabel('Anthropic API key').fill(KEY);
  await settings.getByRole('button', { name: 'Save key' }).click();
  await expect(settings.getByText('sk-ant-…1234')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
}

async function routeAnthropic(
  page: Page,
  handler: (body: { messages: { content: string }[] }) => { status?: number; json: unknown; delayMs?: number },
) {
  const bodies: string[] = [];
  await page.route('https://api.anthropic.com/**', async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const raw = r.request().postData() ?? '';
    bodies.push(raw);
    const out = handler(JSON.parse(raw));
    if (out.delayMs) await new Promise((resolve) => setTimeout(resolve, out.delayMs));
    return r.fulfill({
      status: out.status ?? 200,
      headers: cors,
      contentType: 'application/json',
      body: JSON.stringify(out.json),
    });
  });
  return bodies;
}

const okReply = (text: string) => ({
  json: {
    type: 'message',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify({ text }) }],
  },
});

async function addNoteWithText(page: Page, text: string) {
  await page.locator('header.toolbar').getByRole('button', { name: 'Note', exact: true }).click();
  const noteCard = page.locator('article.card[data-kind="note"]').last();
  const box = noteCard.getByLabel('Note text');
  await box.fill(text);
  return noteCard;
}

test.describe('Tidy with AI on desktop', () => {
  freshBoardEachTest();

  test.beforeEach(async ({ page }) => {
    await cspGuard(page);
  });
  test.afterEach(async ({ page }) => {
    expect(await violations(page)).toEqual([]);
  });

  test('without a key, pressing Tidy with AI opens AI settings and sends nothing', async ({ page }) => {
    const bodies = await routeAnthropic(page, () => okReply('Tidied.'));
    const card = await addNoteWithText(page, 'teh quik fox');
    await card.hover();
    await card.getByRole('button', { name: 'Tidy with AI' }).click();

    await expect(aiSettingsDialog(page)).toBeVisible();
    await expect(tidyDialog(page)).toHaveCount(0);
    expect(bodies).toEqual([]);
  });

  test('shows Now and Tidied side by side, sends only the note text, Keep applies as one undoable step', async ({ page }) => {
    const bodies = await routeAnthropic(page, () => okReply('Buy milk\n- Eggs\n- Bread'));
    await saveKey(page);

    // Rename board and add another card to prove neither is sent.
    await page.getByLabel('Board name').fill('SECRET BOARD NAME');
    await addNoteWithText(page, 'SECRET OTHER CARD');
    const card = await addNoteWithText(page, 'buy  milk\n- eggs\n-  bred');

    await card.hover();
    const tidyBtn = card.getByRole('button', { name: 'Tidy with AI' });
    await tidyBtn.click();

    const dlg = tidyDialog(page);
    await expect(dlg).toBeVisible();
    const nowBox = dlg.getByRole('region', { name: 'Now' });
    const tidiedBox = dlg.getByRole('region', { name: 'Tidied' });
    await expect(nowBox).toHaveText('buy  milk\n- eggs\n-  bred');
    await expect(tidiedBox).toHaveText('Buy milk\n- Eggs\n- Bread');

    // Side by side on desktop.
    const nowRect = await nowBox.boundingBox();
    const tidiedRect = await tidiedBox.boundingBox();
    expect(nowRect).not.toBeNull();
    expect(tidiedRect).not.toBeNull();
    expect(tidiedRect!.x).toBeGreaterThan(nowRect!.x + nowRect!.width / 2);

    // Only the note text was sent.
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain('buy  milk');
    expect(bodies[0]).not.toContain('SECRET OTHER CARD');
    expect(bodies[0]).not.toContain('SECRET BOARD NAME');
    expect(bodies[0]).not.toContain('SECRET-abcd1234');

    // Keep replaces the note text as one undoable change.
    await dlg.getByRole('button', { name: 'Keep' }).click();
    await expect(dlg).toHaveCount(0);
    await expect(card.getByLabel('Note text')).toHaveValue('Buy milk\n- Eggs\n- Bread');

    // One Ctrl+Z restores the old text; Ctrl+Y redoes it.
    await page.keyboard.press('Control+z');
    await expect(card.getByLabel('Note text')).toHaveValue('buy  milk\n- eggs\n-  bred');
    await page.keyboard.press('Control+y');
    await expect(card.getByLabel('Note text')).toHaveValue('Buy milk\n- Eggs\n- Bread');
  });

  test('Escape closes the dialog unchanged and returns focus to the Tidy button', async ({ page }) => {
    await routeAnthropic(page, () => okReply('Clean text.'));
    await saveKey(page);
    const card = await addNoteWithText(page, 'mesy text');

    await card.hover();
    const tidyBtn = card.getByRole('button', { name: 'Tidy with AI' });
    await tidyBtn.click();
    const dlg = tidyDialog(page);
    await expect(dlg.getByRole('region', { name: 'Tidied' })).toHaveText('Clean text.');

    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
    await expect(card.getByLabel('Note text')).toHaveValue('mesy text');
    await expect(tidyBtn).toBeFocused();
  });

  test('shows Already tidy when identical, Nothing to tidy when empty, and plain error on failure', async ({ page }) => {
    let mode: 'same' | 'error' = 'same';
    const bodies = await routeAnthropic(page, () =>
      mode === 'same'
        ? okReply('Already clean.')
        : { status: 429, json: { type: 'error', error: { type: 'rate_limit_error', message: 'slow' } } },
    );
    await saveKey(page);

    // Empty note sends nothing.
    const emptyCard = await addNoteWithText(page, '   ');
    await emptyCard.hover();
    await emptyCard.getByRole('button', { name: 'Tidy with AI' }).click();
    await expect(tidyDialog(page).getByText('Nothing to tidy.')).toBeVisible();
    expect(bodies).toEqual([]);
    await tidyDialog(page).getByRole('button', { name: 'Close', exact: true }).last().click();

    // Identical reply shows "Already tidy." with Close.
    const cleanCard = await addNoteWithText(page, 'Already clean.');
    await cleanCard.hover();
    await cleanCard.getByRole('button', { name: 'Tidy with AI' }).click();
    await expect(tidyDialog(page).getByText('Already tidy.')).toBeVisible();
    await expect(tidyDialog(page).getByRole('button', { name: 'Keep' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Error shows plain message from askClaude.
    mode = 'error';
    await cleanCard.hover();
    await cleanCard.getByRole('button', { name: 'Tidy with AI' }).click();
    await expect(tidyDialog(page).getByText(/too many requests/i)).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('Cancel while the answer is still on its way closes the dialog, stops the request and leaves the note unchanged', async ({ page }) => {
    await routeAnthropic(page, () => ({ ...okReply('Clean text.'), delayMs: 3000 }));
    await saveKey(page);
    const card = await addNoteWithText(page, 'mesy text');

    await card.hover();
    const tidyBtn = card.getByRole('button', { name: 'Tidy with AI' });
    await tidyBtn.click();
    const dlg = tidyDialog(page);
    await expect(dlg.getByText('Tidying…')).toBeVisible();
    const stopped = page.waitForEvent('requestfailed', (r) => r.url().includes('api.anthropic.com') && r.method() === 'POST');

    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await expect(dlg).toHaveCount(0);
    await stopped; // the request was aborted, not just ignored
    await expect(card.getByLabel('Note text')).toHaveValue('mesy text');
    await expect(tidyBtn).toBeFocused();
  });

  test('the AI key going away in another tab while tidying stops it with a plain message and Close', async ({ page }) => {
    await routeAnthropic(page, () => ({ ...okReply('Clean text.'), delayMs: 3000 }));
    await saveKey(page);
    const card = await addNoteWithText(page, 'mesy text');
    await card.hover();
    await card.getByRole('button', { name: 'Tidy with AI' }).click();
    const dlg = tidyDialog(page);
    await expect(dlg.getByText('Tidying…')).toBeVisible();
    const stopped = page.waitForEvent('requestfailed', (r) => r.url().includes('api.anthropic.com') && r.method() === 'POST');

    // Another tab forgets the key: this tab hears about it as a storage event.
    await page.evaluate(() => {
      sessionStorage.removeItem('note-board:ai-key');
      sessionStorage.removeItem('note-board:ai-key-user');
      window.dispatchEvent(new StorageEvent('storage', { key: 'note-board:ai-key' }));
    });
    await expect(dlg.getByText('Tidying…')).toHaveCount(0);
    await expect(dlg.getByText('Your AI key changed, so tidying stopped.')).toBeVisible();
    await stopped;
    await dlg.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(dlg).toHaveCount(0);
    await expect(card.getByLabel('Note text')).toHaveValue('mesy text');
  });

  test('the read-only Now and Tidied panes show the keyboard focus ring', async ({ page }) => {
    await routeAnthropic(page, () => okReply('Clean text.'));
    await saveKey(page);
    const card = await addNoteWithText(page, 'mesy text');
    await card.hover();
    await card.getByRole('button', { name: 'Tidy with AI' }).click();
    const dlg = tidyDialog(page);
    const nowBox = dlg.getByRole('region', { name: 'Now' });
    await expect(dlg.getByRole('region', { name: 'Tidied' })).toHaveText('Clean text.');

    // Tab through the dialog (Close, then the panes) until the Now pane has the focus.
    for (let i = 0; i < 6 && !(await nowBox.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(nowBox).toBeFocused();
    const ring = await nowBox.evaluate((el) => {
      const c = getComputedStyle(el);
      return { style: c.outlineStyle, width: parseFloat(c.outlineWidth) };
    });
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBeGreaterThan(0);
  });

  test('when the Tidy button is gone on close (an old version is shown), focus goes to the note text, not the page', async ({ page }) => {
    // A fixed midday and a fresh page, as in the Version history tests, so skipping 11 minutes ahead saves a version.
    await page.clock.install({ time: new Date(2026, 9, 14, 12) });
    await page.reload();
    await routeAnthropic(page, () => ({ ...okReply('Clean text.'), delayMs: 3000 }));
    await saveKey(page);
    await clickEmpty(page);
    await add(page, 'Note');
    await page.keyboard.type('First draft');
    await clickEmpty(page);
    await page.clock.fastForward('11:00');
    const note = page.getByLabel('Note text').first();
    await note.fill('Second draft');
    await clickEmpty(page);

    await toggleHistory(page);
    const panel = page.getByRole('complementary', { name: 'Version history' });
    const card = page.locator('article.card[data-kind="note"]').first();
    await card.hover();
    await card.getByRole('button', { name: 'Tidy with AI' }).click();
    const dlg = tidyDialog(page);
    await expect(dlg.getByText('Tidying…')).toBeVisible();

    // Something shows an old version while the dialog is open: it closes, and the Tidy button is gone with the preview.
    await panel.getByRole('button', { name: /card|Empty board/ }).first().dispatchEvent('click');
    await expect(dlg).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Tidy with AI' })).toHaveCount(0);
    await expect(page.getByLabel('Note text').first()).toBeFocused();
  });

  test('checklists never show the Tidy with AI button', async ({ page }) => {
    await page.locator('header.toolbar').getByRole('button', { name: 'Checklist', exact: true }).click();
    const todoCard = page.locator('article.card[data-kind="todo"]').last();
    await todoCard.hover();
    await expect(todoCard.getByRole('button', { name: 'Tidy with AI' })).toHaveCount(0);
  });
});

test.describe('Tidy with AI on phone layout', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  freshBoardEachTest();

  test('stacks Now and Tidied vertically on a phone', async ({ page }) => {
    await routeAnthropic(page, () => okReply('Buy milk.'));
    // Save key directly in sessionStorage (same as AI settings without "Remember").
    await page.evaluate((k) => {
      sessionStorage.setItem('note-board:ai-key', k);
      sessionStorage.setItem('note-board:ai-key-user', '');
    }, KEY);
    await page.reload();
    await fontsLoaded(page);

    await page.locator('.phone-bar').getByRole('button', { name: 'Add' }).click();
    await page.getByRole('menu', { name: 'Add' }).getByRole('menuitem', { name: 'Note' }).click();
    const card = page.locator('article.card[data-kind="note"]').last();
    await card.getByLabel('Note text').fill('buy milk');
    await card.getByRole('button', { name: 'Tidy with AI' }).click();

    const dlg = tidyDialog(page);
    const nowBox = dlg.getByRole('region', { name: 'Now' });
    const tidiedBox = dlg.getByRole('region', { name: 'Tidied' });
    await expect(tidiedBox).toHaveText('Buy milk.');

    const nowRect = await nowBox.boundingBox();
    const tidiedRect = await tidiedBox.boundingBox();
    expect(nowRect).not.toBeNull();
    expect(tidiedRect).not.toBeNull();
    expect(tidiedRect!.y).toBeGreaterThanOrEqual(nowRect!.y + nowRect!.height - 1);
  });
});

test('board shared with you never shows Tidy with AI, while a board you shared does', async ({ browser }) => {
  const t = tag();
  const noteBoard = (name: string) => ({
    name,
    snap: true,
    cards: {
      n1: { id: 'n1', kind: 'note', color: 'stone', collapsed: false, x: 40, y: 40, w: null, h: null, text: 'teh note' },
    },
    columns: {},
    order: ['n1'],
  });
  async function person(name: string, boards: Record<string, unknown>, path = '/') {
    const context = await browser.newContext();
    const uid = `demo-${name.toLowerCase()}`;
    await context.addInitScript(
      ([k, v]) => {
        if (!localStorage.getItem(k)) localStorage.setItem(k, v);
      },
      [`${uid}:note-board:v1`, JSON.stringify({ version: 6, home: 'home', boards })] as const,
    );
    const page = await context.newPage();
    const url = new URL(path, 'http://x');
    url.searchParams.set('demo-user', name);
    await page.goto(url.pathname + url.search);
    await fontsLoaded(page);
    return page;
  }

  const alice = await person(`Alice${t}`, { home: noteBoard('Home'), [`trip${t}`]: noteBoard('Trip') });
  await alice.getByRole('button', { name: 'Boards', exact: true }).click();
  await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'Trip' }).click();
  await alice.locator('header.toolbar').getByRole('button', { name: 'Share' }).click();
  const share = alice.getByRole('dialog', { name: /Share/ });
  await share.getByRole('button', { name: 'Share this board' }).click();
  await expect(share.getByLabel('Share link')).toHaveValue(/\?join=/);
  const link = (await share.getByLabel('Share link').inputValue()).replace(/^https?:\/\/[^/]+/, '');
  await alice.keyboard.press('Escape');

  // Alice shared it herself -> she sees Tidy with AI.
  const aliceNote = alice.locator('article.card[data-kind="note"]').first();
  await aliceNote.hover();
  await expect(aliceNote.getByRole('button', { name: 'Tidy with AI' })).toHaveCount(1);

  // Bob joined Alice's board -> Bob does NOT see Tidy with AI.
  const bob = await person(`Bob${t}`, { home: noteBoard('Home') }, link);
  await expect(bob.getByLabel('Board name')).toHaveValue('Trip');
  const bobNote = bob.locator('article.card[data-kind="note"]').first();
  await bobNote.hover();
  await expect(bobNote.getByRole('button', { name: 'Tidy with AI' })).toHaveCount(0);

  await alice.context().close();
  await bob.context().close();
});
