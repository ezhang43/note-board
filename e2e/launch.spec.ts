import { expect, test, type Browser, type Page } from '@playwright/test';
import { cards, fontsLoaded } from './helpers';

// Saving a thought faster from a phone (master report #10): "Share to BusyAnts" (Android opens the app with
// ?share-title=…&share-text=…&share-url=…) and the shortcuts shown when the app's icon is held (?open=…).
// What Android itself shows can't be tested here; e2e/published.spec.ts checks the manifest it reads.

const share = (parts: { title?: string; text?: string; url?: string }) =>
  `/?${new URLSearchParams({ 'share-title': parts.title ?? '', 'share-text': parts.text ?? '', 'share-url': parts.url ?? '' })}`;
const question = (page: Page) => page.getByRole('alertdialog');

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('a shared page asks first, then becomes a link card in view, as one undo step; a reload doesn’t ask again', async ({ page }) => {
    await page.goto(share({ title: 'Ant facts', text: 'https://example.com/ants' }));
    await expect(question(page)).toContainText('Add to “');
    await expect(question(page)).toContainText('Ant facts https://example.com/ants');
    await expect(cards(page)).toHaveCount(0);
    await question(page).getByRole('button', { name: 'Add', exact: true }).tap();
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel('Link title')).toHaveValue('Ant facts');
    await expect.poll(() => new URL(page.url()).search).toBe('');

    await page.getByRole('button', { name: 'Undo', exact: true }).tap();
    await expect(cards(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Redo', exact: true }).tap();
    await expect(cards(page)).toHaveCount(1);
    await page.reload();
    await expect(cards(page)).toHaveCount(1);
    await expect(question(page)).toHaveCount(0);
  });

  test('shared text becomes one note; Cancel adds nothing; long text fits the question', async ({ page }) => {
    await page.goto(share({ text: 'Buy milk\nand eggs' }));
    await question(page).getByRole('button', { name: 'Add', exact: true }).tap();
    await expect(page.getByLabel('Note text')).toHaveValue('Buy milk\nand eggs');

    await page.goto(share({ text: `https://example.com/${'a'.repeat(900)} <b>hi</b>` }));
    await expect(question(page)).toContainText('…');
    const card = question(page).locator('.ask-card');
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await question(page).getByRole('button', { name: 'Cancel' }).tap();
    await expect(question(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(1);
    await expect.poll(() => new URL(page.url()).search).toBe('');
  });

  test('the icon shortcuts open Brain dump, the Checklist panel and today’s Journal; a reload doesn’t open them again', async ({ page }) => {
    for (const [open, name] of [
      ['brain-dump', 'Brain dump'],
      ['checklist', 'Checklist'],
      ['journal', 'Journal'],
    ] as const) {
      await page.goto(`/?open=${open}`);
      const shown = open === 'brain-dump' ? page.getByRole('dialog', { name }) : page.getByRole('button', { name, exact: true, pressed: true });
      await expect(shown, open).toBeVisible();
      expect(new URL(page.url()).search).toBe('');
      await page.reload();
      await expect(page.getByLabel('Board name')).toBeVisible();
      await expect(shown, open).toHaveCount(0);
    }
  });
});

test.describe('on a device that hasn’t had the welcome tour', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('the tour waits for the next ordinary open, so it never covers what was asked for', async ({ page }) => {
    const tour = page.getByRole('dialog', { name: /Add a note or a checklist/ });
    await page.goto('/?open=brain-dump');
    const box = page.getByLabel('Brain dump text');
    await box.click();
    await page.keyboard.type('Buy milk');
    await page.getByRole('button', { name: 'Add 1 card' }).click();
    await expect(page.getByLabel('Note text')).toHaveValue('Buy milk');
    await expect(tour).toHaveCount(0);
    await page.goto('/');
    await expect(tour).toBeVisible();
  });
});

test('an address that only looks like one of these does nothing', async ({ page }) => {
  await page.goto('/?open=everything&share-text=');
  await fontsLoaded(page);
  await expect(question(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.describe('with shared boards', () => {
  const tag = () => Math.random().toString(36).slice(2, 8);
  const panel = (page: Page) => page.getByRole('dialog', { name: /Share/ });
  const linkBox = (page: Page) => panel(page).getByLabel('Share link');

  async function person(browser: Browser, name: string, path = '/') {
    const page = await (await browser.newContext()).newPage();
    const go = async (to: string) => {
      const url = new URL(to, 'http://x');
      url.searchParams.set('demo-user', name);
      await page.goto(url.pathname + url.search);
      await fontsLoaded(page);
    };
    await go(path);
    return { page, go };
  }

  /**
   * The question, asked knowing which boards are shared. In `npm run dev` the pretend server says so a moment after
   * the board is drawn (the published site knows first), so a question asked before that is answered: it asks again.
   */
  async function questionKnowingShares(page: Page) {
    await expect.poll(() => page.evaluate(async () => (await import('/src/store/appStore.ts' as string)).appStore.getState().ui.shares.length)).toBe(1);
    const asked = (await question(page).textContent()) ?? '';
    if (asked.includes('Trip') && !asked.includes('shared with')) await question(page).getByRole('button', { name: 'Add', exact: true }).click();
  }

  test('a shared board is named as one others see; on a view-only board it goes to the person’s own first board', async ({ browser }) => {
    const t = tag();
    const { page: alice, go: aliceGoes } = await person(browser, `Alice${t}`);
    await alice.getByRole('button', { name: 'Boards', exact: true }).click();
    await alice.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name: 'New board' }).click();
    await alice.getByLabel('Board name').fill('Trip');
    await alice.locator('header.toolbar').getByRole('button', { name: 'Share' }).click();
    await panel(alice).getByRole('button', { name: 'Share this board' }).click();
    await expect(linkBox(alice)).toHaveValue(/\?join=/);
    await panel(alice).getByRole('button', { name: /^Link role:/ }).click();
    await panel(alice).getByRole('menu', { name: /^Link role/ }).getByRole('menuitemradio', { name: /^Can view/ }).click();
    await panel(alice).getByRole('button', { name: 'Make a view link' }).click();
    await expect(linkBox(alice)).toHaveValue(/\?join=/);
    const link = (await linkBox(alice).inputValue()).replace(/^https?:\/\/[^/]+/, '');

    await aliceGoes(share({ text: 'Tent' }));
    await questionKnowingShares(alice);
    await expect(question(alice)).toContainText('Add to “Trip”?');
    await expect(question(alice)).toContainText('Everyone this board is shared with will see it.');
    await question(alice).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(alice.getByLabel('Note text')).toHaveValue('Tent');
    expect(new URL(alice.url()).searchParams.get('demo-user')).toBe(`Alice${t}`);

    // Published as a page too: the question says that instead.
    await alice.locator('header.toolbar').getByRole('button', { name: 'Share' }).click();
    await panel(alice).getByRole('button', { name: 'Publish as a page' }).click();
    await expect(panel(alice).getByText(/\/p\/\?id=/).or(panel(alice).locator('input[value*="/p/?id="]')).first()).toBeVisible();
    await aliceGoes(share({ text: 'Stove' }));
    await expect.poll(() => alice.evaluate(async () => Object.keys((await import('/src/store/appStore.ts' as string)).appStore.getState().ui.published).length)).toBe(1);
    await questionKnowingShares(alice);
    if (!/public page/.test((await question(alice).textContent()) ?? '')) await question(alice).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(question(alice)).toContainText('This board has a public page, so anyone with its link will see it.');
    await question(alice).getByRole('button', { name: 'Cancel' }).click();

    const { page: bob, go: bobGoes } = await person(browser, `Bob${t}`, link);
    await expect(bob.getByLabel('Board name')).toHaveValue('Trip');
    await bobGoes(share({ text: 'My own thought' }));
    await questionKnowingShares(bob);
    await expect(question(bob)).toContainText('My own thought');
    await expect(question(bob)).not.toContainText('Trip');
    await expect(question(bob)).not.toContainText('shared with');
    await question(bob).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(bob.getByLabel('Note text')).toHaveValue('My own thought');
    await expect(alice.getByLabel('Note text')).toHaveCount(1);
  });
});
