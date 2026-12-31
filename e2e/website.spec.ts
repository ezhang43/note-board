import { expect, test, type Page } from '@playwright/test';
import { openShortcuts } from './helpers';

// Job 29 (owner request 2026-10-06): a small public website next to the app. The app stays at the
// site's address (so installed apps, bookmarks and share links keep working); the pages live at
// about/, faq/, terms/ and privacy/ beside it.

const PAGES = [
  { path: '/about/', title: 'BusyAnts: plan your week, trip or project on one board', h1: 'Plan your week, trip or project on one calm board.' },
  { path: '/faq/', title: 'BusyAnts: questions and answers', h1: 'Questions and answers' },
  { path: '/terms/', title: 'BusyAnts: terms of use', h1: 'Terms of use' },
  { path: '/privacy/', title: 'BusyAnts: privacy policy', h1: 'Privacy policy' },
];

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('every page that sends people to File says to press ⋯ first: File is not on the toolbar (Gemini review, 2026-12-31)', async ({ page }) => {
  let found = 0;
  for (const path of [...PAGES.map((p) => p.path), '/delete-account/']) {
    await page.goto(path);
    const text = (await page.locator('main').textContent()) ?? '';
    found += text.match(/⋯, then File, then/g)?.length ?? 0;
    expect(text.replace(/⋯, then File, then/g, '').match(/.{0,40}File, then.{0,20}/g) ?? [], path).toEqual([]);
  }
  expect(found).toBeGreaterThan(0);
});

for (const p of PAGES) {
  test(`${p.path} loads with its own title, description and one main heading`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto(p.path);
    await expect(page).toHaveTitle(p.title);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /\w{20,}|.{40,}/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(p.h1);
    // Not the app: no board on these pages.
    await expect(page.getByTestId('canvas')).toHaveCount(0);
    // Headings in order: never skip a level going down.
    const levels = await page.locator('h1, h2, h3, h4').evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])));
    levels.forEach((l, i) => i > 0 && expect(l - levels[i - 1]).toBeLessThanOrEqual(1));
    expect(errors).toEqual([]);
  });

  test(`${p.path} links to the other pages and to the app`, async ({ page }) => {
    for (const q of PAGES) {
      await page.goto(p.path);
      const name = { '/about/': 'About', '/faq/': 'FAQ', '/terms/': 'Terms', '/privacy/': 'Privacy' }[q.path]!;
      await page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name, exact: true }).click();
      await expect(page).toHaveURL(q.path);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(q.h1);
    }
    await page.goto(p.path);
    await page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Open BusyAnts' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByTestId('canvas')).toBeVisible();
  });

  test(`${p.path} has the coffee link, and links leaving the site open safely`, async ({ page }) => {
    await page.goto(p.path);
    await expect(page.getByRole('link', { name: 'Buy me a coffee' }).first()).toHaveAttribute('href', 'https://buymeacoffee.com/ezcookie');
    for (const a of await page.locator('a[href^="http"]').all()) {
      await expect(a).toHaveAttribute('rel', /noopener/);
    }
  });

  test(`${p.path} has no gaps left for the owner to fill`, async ({ page }) => {
    const res = await page.goto(p.path);
    // The whole source, comments included, so a gap can't hide anywhere.
    expect(await res!.text()).not.toContain('[OWNER');
  });

  test(`${p.path} fits a phone screen without sideways scrolling`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(p.path);
    const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(scroll).toBeLessThanOrEqual(client);
    // 16px side margins around the text.
    const box = (await page.locator('main h1').boundingBox())!;
    expect(Math.round(box.x)).toBeGreaterThanOrEqual(16);
  });

  // Owner request 2026-12-27: the dark brown was too intense, so the website is one light beige look for everyone.
  test(`${p.path} is the same light beige page whether the computer is set to light or dark`, async ({ page }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(p.path);
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), scheme).toBe('rgb(251, 247, 239)');
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('.site-header')!).backgroundColor), scheme).toBe('rgb(241, 230, 211)');
      await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#F1E6D3');
    }
  });
}

// Job #79 (owner decision 2026-10-16, "Done List" look): a second start button closes the page, after the comparison.
test('the landing page says what BusyAnts is, shows a demo video of a board and has a start button at the top and at the end', async ({ page }) => {
  await page.goto('/about/');
  await expect(page.getByText('BusyAnts is a visual board for notes and checklists, with your journal and habits beside it. It works offline and on your phone.')).toBeVisible();
  await expect(page.locator('.hero video')).toBeVisible();
  const starts = page.getByRole('link', { name: 'Start your board, free' });
  await expect(starts).toHaveCount(2);
  for (const s of await starts.all()) await expect(s).toHaveAttribute('href', '../');
  const y = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!.y;
  expect(await y(starts.first())).toBeLessThan(await y(page.getByRole('table')));
  expect(await y(starts.last())).toBeGreaterThan(await y(page.locator('.compare-note')));
  await starts.last().click();
  await expect(page).toHaveURL('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
});

// Job #86 (owner, 2026-10-16): the closing honey block, the "Why I made BusyAnts" story removed, a sharper board picture.
test('the About page ends with a beige block: a headline, one line and the start button, just above the footer', async ({ page }) => {
  await page.goto('/about/');
  await expect(page.getByRole('heading', { name: 'Why I made BusyAnts' })).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('I wake up most mornings');
  await expect(page.locator('.close')).toHaveCount(0);
  const block = page.locator('section.closing');
  await expect(block.getByRole('heading', { level: 2, name: 'Ready to clear your head?' })).toBeVisible();
  await expect(block.locator('.lead')).toHaveText('Free. Works offline and on your phone.');
  await expect(page.locator('main')).not.toContainText(/payment/i); // owner request 2026-12-27
  const start = block.getByRole('link', { name: 'Start your board, free' });
  await expect(start).toHaveAttribute('href', '../');
  // Beige, as at the top, with a honey button; and the last thing in the page before the footer.
  const fill = (l: ReturnType<Page['locator']>) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await fill(block)).toBe('rgb(241, 230, 211)');
  expect(await fill(start)).toBe('rgb(255, 207, 63)');
  expect(await block.evaluate((el) => el.nextElementSibling === null && el.parentElement!.nextElementSibling!.matches('footer.site-footer'))).toBe(true);
  // The button keeps a keyboard focus ring.
  await start.focus();
  expect(await start.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  // It fits a 320px phone with no sideways scrolling.
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = (await block.boundingBox())!;
  expect(box.x).toBe(0);
  expect(Math.round(box.width)).toBe(320);
  const link = (await start.boundingBox())!;
  expect(link.x).toBeGreaterThanOrEqual(16);
  expect(link.x + link.width).toBeLessThanOrEqual(320 - 16);
});

// Owner request 2026-12-27: "the sample video ... must be absolutely pristine". Every pixel is a real one: the clip is
// shown at 1200x750 and holds exactly twice that, and its first picture is the poster (saved without any loss).
test('the demo is pin sharp: exactly twice the pixels it is shown at, and as clean as a lossless picture', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/about/');
  const video = page.locator('.hero video');
  await expect(video).toHaveAttribute('width', '1200');
  await expect(video).toHaveAttribute('height', '750');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
  expect(await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([2400, 1500]);
  // On screen it is exactly 1200x750 (no border inside it), so nothing is stretched or squeezed.
  const box = (await video.boundingBox())!;
  expect([box.width, box.height]).toEqual([1200, 750]);
  const worst = await video.evaluate(async (v: HTMLVideoElement) => {
    v.pause();
    await new Promise<void>((r) => { v.addEventListener('seeked', () => r(), { once: true }); v.currentTime = 0.001; });
    const img = new Image();
    img.src = v.poster;
    await img.decode();
    const pixels = (source: CanvasImageSource) => {
      const c = new OffscreenCanvas(2400, 1500);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(source, 0, 0, 2400, 1500);
      return g.getImageData(0, 0, 2400, 1500).data;
    };
    const a = pixels(img);
    const b = pixels(v);
    let sum = 0;
    let off = 0;
    for (let i = 0; i < a.length; i += 4) {
      // The worst of red, green and blue, so a duller color counts as much as a softer edge.
      const gap = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      sum += gap;
      if (gap > 24) off++;
    }
    return { width: img.naturalWidth, mean: sum / (a.length / 4), off: off / (a.length / 4) };
  });
  expect(worst.width).toBe(2400);
  expect(worst.mean).toBeLessThan(1.5); // of 255: no color shift
  expect(worst.off).toBeLessThan(0.0005); // no fuzz round the letters, no dulled thin lines
});

// Owner request 2026-12-27: the video shows it all now, so these sections went.
test('the About page no longer has Try it, the phone and AI sections, Quick answers, or the "More in BusyAnts" line', async ({ page }) => {
  await page.goto('/about/');
  for (const id of ['try', 'phone', 'ai', 'faq']) await expect(page.locator(`#${id}`), id).toHaveCount(0);
  for (const name of ['Try it: tick one off', 'Works well on a phone', 'No AI pushed on you', 'Quick answers']) await expect(page.getByRole('heading', { name }), name).toHaveCount(0);
  await expect(page.locator('main input, main details')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('More in BusyAnts');
  await expect(page.locator('main')).not.toContainText(/\bAI\b/);
});

test('the safety points are a ticked done list: two columns on a computer, one on a phone, hairlines, no boxes or honey stripe', async ({ page }) => {
  await page.goto('/about/');
  const items = page.locator('#safe ul.done-list > li');
  const style = (i: number) => items.nth(i).evaluate((el) => {
    const s = getComputedStyle(el);
    const tick = getComputedStyle(el, '::before');
    return { top: s.borderTopWidth, bottom: s.borderBottomWidth, radius: s.borderTopLeftRadius, bg: s.backgroundColor, tickW: tick.width, tickBg: tick.backgroundColor };
  });
  const s = await style(0);
  expect(s).toMatchObject({ top: '0px', bottom: '1px', radius: '0px', tickW: '24px' });
  expect(s.bg).toBe('rgba(0, 0, 0, 0)');
  expect(s.tickBg).not.toBe('rgba(0, 0, 0, 0)');
  const a = (await items.nth(0).boundingBox())!;
  const b = (await items.nth(1).boundingBox())!;
  expect(b.y).toBe(a.y); // two across on a computer
  expect(b.x).toBeGreaterThan(a.x + a.width - 1);
  await page.setViewportSize({ width: 390, height: 800 });
  const c = (await items.nth(1).boundingBox())!;
  expect(c.y).toBeGreaterThan((await items.nth(0).boundingBox())!.y); // one column on a phone
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the safety section says only what the app does', async ({ page }) => {
  await page.goto('/about/');
  await expect(page.locator('#safe h2')).toHaveText('Your boards are safe');
  await expect(page.locator('#safe ul.done-list h3')).toHaveText(['Undo and redo', 'Version history', 'Backups you can download', 'Works offline', 'Saved in two places', 'Bring your notes in']);
  await expect(page.locator('#safe')).toContainText('newest 100 versions');
});

test('the FAQ still answers "Does BusyAnts use AI?"', async ({ page }) => {
  await page.goto('/faq/#ai');
  const fold = page.locator('details:has(#ai)');
  await expect(fold).toHaveAttribute('open', '');
  await expect(fold).toContainText('BusyAnts has no AI of its own');
  await expect(fold).toContainText('until you add your own key');
  await expect(fold).toContainText('optional');
  await expect(fold).toContainText('you set up yourself');
});

// Job #79 (owner decision 2026-10-16): the "Done List" look. The board picture is shown big under the hero text
// (it was a small thumbnail beside it, and a dark blob on a phone in dark mode).
test('the demo video is big, under the start button, framed so it stands out, and starts on the first screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/about/');
  await expect(page.locator('svg.ant')).toHaveCount(0);
  const shot = page.locator('.hero video');
  await expect(shot).toBeVisible();
  // Size set in the HTML so the page does not jump while it loads.
  await expect(shot).toHaveAttribute('width', /\d+/);
  await expect(shot).toHaveAttribute('height', /\d+/);
  await expect(page.locator('.site-brand img')).toBeVisible();
  const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!;
  const start = page.getByRole('link', { name: 'Start your board, free' }).first();
  expect((await box(shot)).width).toBe(1200);
  // The product shows without scrolling: a good part of the clip is on the first screen.
  expect((await box(shot)).y).toBeLessThan(560);
  expect((await box(shot)).y).toBeGreaterThan((await box(start)).y + (await box(start)).height);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 800 });
    // Nearly the full phone width, inside the 16px side margins, with a visible frame.
    const b = await box(shot);
    expect(b.width).toBeGreaterThan(340);
    expect(b.x).toBeGreaterThanOrEqual(16);
    // The thin black line (owner yes, 2026-12-27) is drawn round the clip, not inside it, so it takes no pixels from the picture.
    const line = await shot.evaluate((el) => { const c = getComputedStyle(el); return [c.borderTopWidth, c.boxShadow]; });
    expect(line[0], scheme).toBe('0px');
    expect(line[1], scheme).toContain('rgb(42, 36, 27) 0px 0px 0px 1px');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
  }
});

test('the sections and the table line up on one left edge on a computer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/about/');
  const x = async (sel: string) => Math.round((await page.locator(sel).first().boundingBox())!.x);
  const edge = await x('table.compare');
  for (const sel of ['#safe h2', '#safe ul.done-list', '#how h2', '#how ol.steps', '#compare h2', '#trust h2']) expect(await x(sel), sel).toBe(edge);
});

test('the About page compares BusyAnts with Milanote, Notion, Miro and Trello in a real table, dated and sourced', async ({ page }) => {
  await page.goto('/about/');
  await expect(page.getByRole('heading', { level: 2, name: 'Also in BusyAnts' })).toHaveCount(0);
  await expect(page.locator('ul.also')).toHaveCount(0);
  const heading = page.getByRole('heading', { level: 2, name: 'How BusyAnts stacks up' });
  await expect(heading).toBeVisible();
  const table = page.getByRole('table');
  await expect(table).toHaveCount(1);
  await expect(table.locator('caption')).not.toBeEmpty();
  await expect(table.locator('thead th[scope="col"]')).toHaveText(['Feature', 'BusyAnts', 'Milanote', 'Notion', 'Miro', 'Trello']);
  const rows = table.locator('tbody tr');
  expect(await rows.count()).toBeGreaterThanOrEqual(4);
  // Only what was confirmed against each app's own pages in October 2026 (job #164).
  const cell = (row: string, app: string) => table.locator('tbody tr', { has: page.getByRole('rowheader', { name: row }) }).locator(`td[data-app="${app}"]`);
  await expect(cell('Free, with no card or board limits', 'Milanote')).toContainText('100 notes, images or links');
  await expect(cell('Free, with no card or board limits', 'Notion')).toContainText('Limited once shared');
  await expect(table).not.toContainText('1,000 blocks');
  await expect(cell('Version history', 'Notion')).toContainText('7 days');
  for (const app of ['Milanote', 'Trello']) await expect(cell('Works offline', app)).toContainText('Not confirmed');
  await expect(table.locator('tbody th[scope="row"]')).toHaveCount(await rows.count());
  // BusyAnts says yes to every row; every cell has words for a screen reader, not only a symbol.
  const cells = table.locator('tbody td');
  for (const c of await cells.all()) await expect(c.locator('.sr-only, .word')).toHaveCount(1);
  await expect(table.locator('tbody tr td:nth-of-type(1) .sr-only')).toHaveText(Array(await rows.count()).fill('Yes'));
  await expect(page.locator('.compare-note')).toContainText('Compared with each app\'s free plan and public feature pages, October 2026.');
  await expect(page.locator('.compare-note').getByRole('link', { name: 'support@busyants.work' })).toHaveAttribute('href', 'mailto:support@busyants.work');
  // Each app's own logo sits by its name (owner request 2026-12-27). The name is beside it in words, so the picture has no alt text.
  const heads = table.locator('thead th[scope="col"]');
  for (let i = 1; i <= 5; i++) {
    const logo = heads.nth(i).locator('img');
    await expect(logo).toHaveCount(1);
    await expect(logo).toHaveAttribute('alt', '');
    await expect.poll(() => logo.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    const b = (await logo.boundingBox())!;
    expect(b.height).toBe(32); // one size, so none looks favored
  }
  await expect(page.locator('.compare-note')).toContainText('Names and logos belong to their owners.');
});

test('on a phone the comparison table turns into one block per feature, with every app named in it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/about/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const table = page.locator('table.compare');
  const names = ['BusyAnts', 'Milanote', 'Notion', 'Miro', 'Trello'];
  for (const row of await table.locator('tbody tr').all()) {
    const cells = row.locator('td');
    expect(await cells.evaluateAll((tds) => tds.map((td) => td.getAttribute('data-app')))).toEqual(names);
    // The app's name shows on screen beside each answer (on screen only: screen readers hear the column
    // header), and every answer fits on screen.
    const shown = await cells.evaluateAll((tds) => tds.map((td) => getComputedStyle(td, '::before').content));
    expect(shown).toEqual(names.map((n) => `"${n}" / ""`));
    // ... with its logo.
    expect((await cells.evaluateAll((tds) => tds.map((td) => getComputedStyle(td, '::before').backgroundImage))).every((b) => b.startsWith('url('))).toBe(true);
    for (const c of await cells.all()) {
      await expect(c).toBeVisible();
      const b = (await c.boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(390);
    }
  }
});

// Job #59 (owner request 2026-10-16): one system on all four pages: a block across the top holds the nav and the page
// title. Job #79: titles in Familjen Grotesk. Light beige since 2026-12-27 (it was honey, and dark brown in dark mode).
type Rgb = [number, number, number];
const toRgb = (css: string): Rgb => css.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number) as Rgb;
const luminance = ([r, g, b]: Rgb) => {
  const [lr, lg, lb] = [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

for (const p of PAGES) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${p.path} has a light beige block at the top in ${scheme} mode, with readable text`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(p.path);
      const c = await page.evaluate(() => {
        const css = (el: Element, prop: string) => getComputedStyle(el).getPropertyValue(prop);
        const nav = document.querySelector('.site-header a[aria-current="page"]')!;
        return {
          slab: css(document.querySelector('.site-header')!, 'background-color'),
          page: css(document.body, 'background-color'),
          h1: css(document.querySelector('main h1')!, 'color'),
          h1Font: css(document.querySelector('main h1')!, 'font-family'),
          nav: css(nav, 'color'),
        };
      });
      // Light and soft: nearly as light as the page, and beige (warm, but far from the old honey and brown).
      const [r, , b] = toRgb(c.slab);
      expect(luminance(toRgb(c.slab))).toBeGreaterThan(0.75);
      expect(r - b).toBeGreaterThan(15);
      expect(r - b).toBeLessThan(45);
      expect(c.h1Font).toContain('Familjen Grotesk');
      // It still shows against the page, and the text on it passes WCAG AA.
      expect(contrast(toRgb(c.slab), toRgb(c.page))).toBeGreaterThanOrEqual(1.12);
      expect(contrast(toRgb(c.h1), toRgb(c.slab))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(toRgb(c.nav), toRgb(c.slab))).toBeGreaterThanOrEqual(4.5);
      // The page title sits on the slab, not on the plain page below it.
      const bg = await page.evaluate(() => {
        const h1 = document.querySelector('main h1')!.getBoundingClientRect();
        const header = document.querySelector('.site-header')!.getBoundingClientRect();
        return { h1Top: h1.top, headerBottom: header.bottom };
      });
      expect(bg.h1Top).toBeGreaterThanOrEqual(bg.headerBottom);
    });
  }

  test(`${p.path} on a phone puts the page links on their own row, with big enough tap targets`, async ({ page }) => {
    // Down to 320px wide (small phones), the ant, the name and Open BusyAnts still share the first row.
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(p.path);
      const nav = page.getByRole('navigation', { name: 'Site' });
      await expect(nav.getByRole('link')).toHaveCount(6);
      const mid = async (name: string) => {
        const b = (await nav.getByRole('link', { name, exact: true }).boundingBox())!;
        return { mid: Math.round(b.y + b.height / 2), h: b.height };
      };
      const brand = await mid('BusyAnts');
      const open = await mid('Open BusyAnts');
      expect(open.mid).toBe(brand.mid);
      const pages = await Promise.all(['About', 'FAQ', 'Terms', 'Privacy'].map(mid));
      expect(new Set(pages.map((l) => l.mid)).size).toBe(1);
      expect(pages[0].mid).toBeGreaterThan(brand.mid);
      // 44px tall: easy to tap, and no link text broken over two lines.
      for (const l of [...pages, open]) expect(l.h).toBeGreaterThanOrEqual(44);
      for (const l of pages) expect(l.h).toBeLessThan(60);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });
}

// Job #79: the FAQ, Terms and Privacy pages fold each question or section open and shut (native <details>).
for (const path of ['/faq/', '/terms/', '/privacy/']) {
  test(`${path} folds each section: the first is open, the rest open with a click or the keyboard`, async ({ page }) => {
    await page.goto(path);
    const folds = page.locator('main details');
    const n = await folds.count();
    expect(n).toBeGreaterThanOrEqual(5);
    // Every section heading is the clickable line of its fold.
    await expect(page.locator('main h2')).toHaveCount(n);
    await expect(page.locator('main details > summary > h2')).toHaveCount(n);
    await expect(folds.first()).toHaveAttribute('open', '');
    for (let i = 1; i < n; i++) await expect(folds.nth(i)).not.toHaveAttribute('open', '');
    const second = folds.nth(1);
    await second.locator('summary').click();
    await expect(second).toHaveAttribute('open', '');
    await expect(second.locator('p, li').first()).toBeVisible();
    await second.locator('summary').click();
    await expect(second).not.toHaveAttribute('open', '');
    await second.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(second).toHaveAttribute('open', '');
  });
}

test('a link to one FAQ question opens that question', async ({ page }) => {
  await page.goto('/faq/#import');
  const fold = page.locator('details:has(#import)');
  await expect(fold).toHaveAttribute('open', '');
  await expect(fold.locator('p').first()).toBeVisible();
  // And while already on the page.
  await page.evaluate(() => (location.hash = 'offline'));
  await expect(page.locator('details:has(#offline)')).toHaveAttribute('open', '');
  // A broken link (bad % code) does no harm: no page error, the first fold stays open.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/faq/#%E0%A4');
  await expect(page.locator('main details').first()).toHaveAttribute('open', '');
  expect(errors).toEqual([]);
});

test('printing a folded page prints every section, not only the open one', async ({ page }) => {
  await page.goto('/privacy/');
  const closed = page.locator('main details:not([open]) p').first();
  await expect(closed).toBeHidden();
  await page.emulateMedia({ media: 'print' });
  await expect(closed).toBeVisible();
});

test('the Delete your account page shows its steps as numbered steps, all open', async ({ page }) => {
  await page.goto('/delete-account/');
  await expect(page.locator('main details')).toHaveCount(0);
  const steps = page.locator('main ol.steps > li');
  await expect(steps).toHaveCount(5);
  for (const st of await steps.all()) await expect(st).toBeVisible();
  // Each step gets its own big number badge.
  const badge = await steps.first().evaluate((li) => {
    const b = getComputedStyle(li, '::before');
    return { content: b.content, width: parseFloat(b.width) };
  });
  expect(badge.content).toContain('counter');
  expect(badge.width).toBeGreaterThanOrEqual(24);
});

test('the legal pages name BusyAnts, the date, the law and a way to get in touch', async ({ page }) => {
  await page.goto('/terms/');
  const terms = page.locator('main');
  await expect(terms).toContainText('Effective from December 29, 2026');
  await expect(terms).toContainText('deleting in the app leaves feedback you sent, which is deleted when you ask by email');
  await expect(terms).toContainText('State of Maryland, United States');
  await expect(terms.getByRole('link', { name: 'support@busyants.work' })).toHaveAttribute('href', 'mailto:support@busyants.work');

  await page.goto('/privacy/');
  const privacy = page.locator('main');
  await expect(privacy).toContainText('Effective from December 29, 2026');
  await expect(privacy).toContainText('australia-southeast1 (Sydney, Australia)');
  await expect(privacy).toContainText('may be processed outside your own country');
  await expect(privacy).not.toContainText('us-central');
  await expect(privacy).toContainText('within 30 days');
  await expect(privacy).toContainText('Some US states give their residents extra privacy rights');
  // Sections fold shut (job #79), so the email link may sit in a closed one.
  await expect(privacy.getByRole('link', { name: 'support@busyants.work', includeHidden: true })).toHaveAttribute('href', 'mailto:support@busyants.work');
  await expect(privacy).toContainText('any weights you enter with their dates');
  await expect(privacy.getByRole('link', { name: 'ezhang43@gmail.com', includeHidden: true }).first()).toHaveAttribute('href', 'mailto:ezhang43@gmail.com');
  // The Google Calendar panel asks for calendar access, so the policy says what it does with it.
  await expect(privacy.getByRole('heading', { name: 'Google Calendar' })).toBeVisible();
  await expect(privacy).toContainText('never saved with your boards');
  // The Visualizer reads past and deleted events to count them, keeping no copy and sending no titles (job viz-calendar-events).
  await expect(privacy).toContainText('reads your past and deleted events');
  await expect(privacy).toContainText('their titles are never sent to Anthropic');
  // Feedback (job #69): stored with your email so the maker can reply; deleted on request. Its section folds open.
  await page.locator('details:has(h3:text("Feedback you send")) > summary').click();
  await expect(privacy.getByRole('heading', { name: 'Feedback you send' })).toBeVisible();
  await expect(privacy).toContainText('stored with your email address');
  await expect(privacy).toContainText('deleting your account in BusyAnts doesn’t remove it');
  // Nothing promises "everything" goes without saying feedback stays (it goes only when asked by email).
  await expect(privacy).toContainText('Delete your account and everything stored online except feedback you sent');
  await expect(privacy).toContainText('your account and everything stored online for it, feedback included, will be deleted within 30 days');
  await expect(privacy).not.toContainText('and everything will be deleted');

  // A link to the question opens its fold.
  await page.goto('/faq/#delete');
  await expect(page.locator('details:has(#delete) p').getByRole('link', { name: 'ezhang43@gmail.com' })).toHaveAttribute('href', 'mailto:ezhang43@gmail.com');
});

// Job 123 (owner decision 2026-10-19): the optional Claude connector has its own short section, and is listed with the services.
test('the Privacy policy has a short, true section about the optional Claude connector', async ({ page }) => {
  await page.goto('/privacy/');
  const privacy = page.locator('main');
  await expect(privacy.getByRole('heading', { name: 'The Claude connector (optional)' })).toBeVisible();
  const section = privacy.locator('details:has(h2:text("The Claude connector"))');
  await section.locator('summary').click();
  await expect(section).toContainText('runs on your own computer');
  await expect(section).toContainText('your own Google account');
  await expect(section).toContainText('kept in a file on that computer');
  await expect(section).toContainText('only when you ask Claude to');
  await expect(section).toContainText('deleting is switched off');
  await expect(section).toContainText('Anthropic');
  await expect(section.getByRole('link', { name: 'privacy policy' })).toHaveAttribute('href', 'https://www.anthropic.com/legal/privacy');
  await expect(section).toContainText('BusyAnts stores nothing new');
  // Listed with the other services.
  const services = privacy.locator('details:has(h2:text("who helps run it"))');
  await expect(services).toContainText('Anthropic');
  await expect(services).toContainText('Claude connector');
});

// Job 13 (owner decision 2026-11-12): the AI features send what the person chose straight to Anthropic with their own key.
test('the Privacy policy says what an AI button sends, to whom, and with whose key', async ({ page }) => {
  await page.goto('/privacy/');
  const privacy = page.locator('main');
  await expect(privacy).toContainText('Effective from December 29, 2026');
  const section = privacy.locator('details:has(h2:text("An AI key you enter"))');
  await section.locator('summary').click();
  await expect(section).toContainText('used only when you press an AI button or Test key, or when the Visualizer sorts your finished items by itself');
  await expect(section).toContainText('Sort with AI sends the text of finished checklist items from your own boards (never from boards someone else shared with you) straight from your browser to Anthropic, with your own key');
  await expect(section).toContainText('For a finished sub-item it also sends the text of the item it sits under, as context, even if that item is not ticked.');
  // Tidy with AI sends a whole note, so the policy may not say that no notes are sent (found by the review of 2026-12-29).
  await expect(section).toContainText('Tidy with AI sends the full text of the one note you selected');
  await expect(section).not.toContainText('No board names, list names or notes are sent');
  await expect(section).toContainText('never passes through BusyAnts');
  await expect(section).not.toContainText('not sent anywhere else yet');
  await expect(section.getByRole('link', { name: 'privacy policy' })).toHaveAttribute('href', 'https://www.anthropic.com/legal/privacy');
  const services = privacy.locator('details:has(h2:text("who helps run it"))');
  await expect(services).toContainText('when you press an AI button with your own key');
  await expect(services).toContainText('the full text of a note when you press Tidy with AI on it');
  await expect(services).not.toContainText('only if you use the optional Claude connector');
});

// Review of 2026-12-29: the pages had fallen behind Trash, the three kinds of share link and public pages.
test('the Privacy policy and FAQ say what happens to a deleted board, who can change a shared one, and how calendar data is used', async ({ page }) => {
  await page.goto('/privacy/');
  const fold = (heading: string) => page.locator(`main details:has(h2:text("${heading}"))`);
  const kept = fold('How long it is kept');
  await expect(kept).toContainText('goes to Trash, which is kept online with your boards for 30 days');
  await expect(kept).toContainText('press Delete now');
  await expect(kept).toContainText('is deleted for everyone, and that person’s own copy goes to their Trash in the same way');
  await expect(kept).not.toContainText('leaves your online copy at the next save');
  await expect(kept).toContainText('your public pages');
  const who = fold('Who can see your data');
  await expect(who).toContainText('changed only by those who can edit it');
  await expect(who).toContainText('A public page can be read by anyone who has its link');
  await expect(fold('What is stored when you sign in')).toContainText('what each person may do on it (edit, comment or view)');
  // What Google asks an app that reads a calendar to say.
  const calendar = fold('Google Calendar');
  await expect(calendar).toContainText('never used to develop, improve or train AI or machine learning models');
  await expect(calendar).toContainText('Limited Use');
  await expect(calendar.getByRole('link', { name: 'Google API Services User Data Policy', includeHidden: true })).toHaveAttribute('href', 'https://developers.google.com/terms/api-services-user-data-policy');

  await page.goto('/faq/');
  const answer = (id: string) => page.locator(`main details:has(#${id})`);
  for (const role of ['Can edit', 'Can comment', 'Can view']) await expect(answer('sharing')).toContainText(role);
  await expect(answer('sharing')).not.toContainText('and can change everything on it');
  await expect(answer('sharing')).toContainText('Publish as a page');
  await expect(answer('saved')).toContainText('publish one as a page');
  await expect(answer('get-back')).toContainText('waits in Trash for 30 days');
  await expect(answer('get-back')).toContainText('A board you had shared comes back as yours alone');
  await expect(answer('ai')).toContainText('Tidy with AI');
  await expect(answer('ai')).toContainText('the full text of that note');
});

// Review of 2026-12-29: the Terms described only edit links, as sharing was before comment links, view links and public pages.
test('the Terms say what each kind of share link and a public page let people do', async ({ page }) => {
  await page.goto('/terms/');
  const sharing = page.locator('main details:has(h2:text-is("Sharing"))');
  await expect(sharing).toContainText('A share link lets people edit, comment or only view.');
  await expect(sharing).toContainText('With an edit link they can also change them, with a comment link they can only add comments, and with a view link they can do neither.');
  await expect(sharing).not.toContainText('signs in can see and change that board');
  await expect(sharing).toContainText('can turn its links off, change what someone can do and remove people');
  await expect(sharing).toContainText('until you unpublish it, anyone with the page\'s link can see that board without signing in');
  await expect(sharing).toContainText('Boards inside it stay private unless you publish them too');
  await expect(sharing).toContainText('You\'re responsible for what you put on boards you share or publish.');
});

test('the app still opens at its own address, and a share link in the existing format still opens the app', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.goto('/?join=sabc123.k3y');
  await expect(page.getByTestId('canvas')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('join')).toBe('sabc123.k3y');
  expect(errors).toEqual([]);
});

test('the keyboard shortcuts panel links to the website pages', async ({ page }) => {
  await page.goto('/');
  await openShortcuts(page);
  const panel = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  for (const [name, path] of [
    ['About BusyAnts', '/about/'],
    ['FAQ', '/faq/'],
    ['Terms of use', '/terms/'],
    ['Privacy policy', '/privacy/'],
  ]) {
    await expect(panel.getByRole('link', { name, exact: true })).toHaveAttribute('href', path);
  }
});

// Job #53: the toolbar ant leads back to the website, in a new tab so the board stays open.
test('the toolbar ant links to the About page in a new tab', async ({ page, context }) => {
  await page.goto('/');
  const ant = page.locator('.toolbar').getByRole('link', { name: 'BusyAnts website' });
  await expect(ant).toHaveAttribute('href', '/about/');
  await expect(ant).toHaveAttribute('target', '_blank');
  await expect(ant).toHaveAttribute('title', 'BusyAnts website');
  const [tab] = await Promise.all([context.waitForEvent('page'), ant.click()]);
  await tab.waitForLoadState();
  expect(new URL(tab.url()).pathname).toBe('/about/');
  await expect(page.getByTestId('canvas')).toBeVisible();
});

test.describe('on a phone-sized screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

  test('the ⋯ menu links to the About page', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('toolbar', { name: 'Board actions' }).getByRole('button', { name: 'More', exact: true }).tap();
    const link = page.getByRole('dialog', { name: 'More' }).getByRole('link', { name: 'About BusyAnts' });
    await expect(link).toHaveAttribute('href', '/about/');
  });

  test('the top bar ant links to the About page in a new tab', async ({ page }) => {
    await page.goto('/');
    const ant = page.locator('.toolbar').getByRole('link', { name: 'BusyAnts website' });
    await expect(ant).toHaveAttribute('href', '/about/');
    await expect(ant).toHaveAttribute('target', '_blank');
  });
});

// Job #87 (owner decisions, 2026-10-17): a silent looping demo video replaces the big board picture, and the About page
// gains 3 steps, feature tiles, a trust band and a FAQ preview. The tests run with "reduce motion" on (see
// playwright.config.ts), so the video ones turn it off for themselves.
const SECTION_IDS = ['demo', 'safe', 'how', 'compare', 'trust', 'start'];

test('the About page sections come in this order: demo, safe, 3 steps, comparison, trust band, closing', async ({ page }) => {
  await page.goto('/about/');
  await expect(page.locator('main > *')).toHaveCount(SECTION_IDS.length);
  expect(await page.locator('main > *').evaluateAll((els) => els.map((e) => `${e.tagName}#${e.id}`))).toEqual(SECTION_IDS.map((id) => `SECTION#${id}`));
  await expect(page.locator('#how h2')).toHaveText('How it works');
  await expect(page.locator('#how ol.steps > li')).toHaveCount(3);
  expect(await page.locator('#safe ul.done-list > li').count()).toBeGreaterThanOrEqual(6);
  await expect(page.locator('#trust h2')).toHaveText('What you can count on');
});

test('the demo video is silent, loops, plays by itself and has the board picture as its poster', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/about/');
  const video = page.locator('.hero video');
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute('autoplay', '');
  await expect(video).toHaveAttribute('loop', '');
  await expect(video).toHaveAttribute('playsinline', '');
  await expect(video).toHaveAttribute('poster', /board.*\.webp/);
  // The clip shows a ticked item staying in place (the app's behavior since job 200), so the description must not say it moves.
  await expect(video).toHaveAttribute('aria-label', /ticking an item that stays in place, struck through/);
  expect((await video.getAttribute('aria-label'))!).not.toMatch(/Completed/);
  // It shows the Journal and Habits too (owner request 2026-12-27).
  await expect(video).toHaveAttribute('aria-label', /Journal/);
  await expect(video).toHaveAttribute('aria-label', /Habits/);
  // ... and switching between boards made for different things (owner request 2026-12-27).
  await expect(video).toHaveAttribute('aria-label', /a trip, a project and a week/);
  // ... and the main checklist and the calendar open at the same time (owner request 2026-12-29).
  await expect(video).toHaveAttribute('aria-label', /the main checklist on the left and Google Calendar on the right, open together/);
  expect(await video.evaluate((v: HTMLVideoElement) => v.muted && v.loop)).toBe(true);
  expect(await video.evaluate((v: HTMLVideoElement) => v.poster)).toMatch(/board.*\.webp$/);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0)).toBe(true);
  // The video stands alone: no separate still picture beside it.
  await expect(page.locator('.hero img.shot')).toHaveCount(0);
  // Sharpness comes first, but a computer's clip stays under 7.5 MB and a phone's under 3 MB (MP4 for Safari and iPhone, WebM for the rest).
  const sources = await video.locator('source').evaluateAll((els: HTMLSourceElement[]) => els.map((s) => ({ src: s.src, type: s.type.split(';')[0] })));
  expect(sources.map((s) => s.type).sort()).toEqual(['video/mp4', 'video/mp4', 'video/webm', 'video/webm']);
  for (const s of sources) {
    const res = await page.request.get(s.src);
    expect(res.ok(), s.src).toBe(true);
    expect((await res.body()).length, s.src).toBeLessThan((s.src.includes('small') ? 3 : 7.5) * 1024 * 1024);
  }
  const duration = await video.evaluate((v: HTMLVideoElement) => new Promise<number>((r) => (v.duration ? r(v.duration) : v.addEventListener('loadedmetadata', () => r(v.duration), { once: true }))));
  expect(duration).toBeGreaterThanOrEqual(25);
  expect(duration).toBeLessThanOrEqual(60);
});

test('a phone gets a smaller copy of the clip, still sharper than its screen; a computer gets the full one', async ({ page }) => {
  for (const [width, file, pixels] of [[1280, /^demo(?!-small).*\.webm$/, 2400], [390, /^demo-small.*\.webm$/, 1200]] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/about/');
    const video = page.locator('.hero video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentSrc.split('/').pop()), String(width)).toMatch(file);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), String(width)).toBe(pixels);
  }
});

// Owner requests 2026-12-27 and 2026-12-29: the clip shows a board, then other boards for other uses, the main checklist and the calendar
// open together, the Journal and Habits. The five labels under it say what
// is on, by themselves: they are words, not buttons (owner decision 2026-10-18: no buttons, it just plays).
test('five labels under the clip name its parts, and the one that is playing lights up', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/about/');
  const video = page.locator('.hero video');
  const parts = page.locator('.hero ol.parts > li');
  await expect(parts.locator('h2')).toHaveText(['Your board', 'More boards', 'Side by side', 'Journal', 'Habits']);
  await expect(parts.getByRole('button')).toHaveCount(0);
  await expect(parts.getByRole('link')).toHaveCount(0);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
  const starts = await parts.evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.start)));
  const duration = await video.evaluate((v: HTMLVideoElement) => v.duration);
  expect(starts[0]).toBe(0);
  for (const [i, s] of starts.entries()) {
    expect((starts[i + 1] ?? duration) - s).toBeGreaterThan(6); // each part gets a proper look
    await video.evaluate((v: HTMLVideoElement, t) => { v.pause(); v.currentTime = t; }, s + 2);
    await expect.poll(() => parts.evaluateAll((els) => els.map((e) => e.classList.contains('on')))).toEqual([0, 1, 2, 3, 4].map((n) => n === i));
  }
  // The last label stays lit on the very last picture, so nothing blinks as the clip starts over.
  await video.evaluate((v: HTMLVideoElement) => { v.loop = false; v.currentTime = v.duration; });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime > v.duration - 0.05 && !v.seeking)).toBe(true);
  await expect.poll(() => parts.evaluateAll((els) => els.map((e) => e.classList.contains('on')))).toEqual([false, false, false, false, true]);
  // Side by side under the clip on a computer, one under another on a phone.
  const y = async (i: number) => (await parts.nth(i).boundingBox())!.y;
  expect(await y(4)).toBe(await y(0));
  expect(await y(0)).toBeGreaterThan((await video.boundingBox())!.y + 750);
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await y(1)).toBeGreaterThan(await y(0));
});

test('the five labels and the three steps never leave one alone on a second row, whatever the width', async ({ page }) => {
  await page.goto('/about/');
  for (const width of [640, 768, 820, 900, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    // Five labels: five across, three and two, or one under another. Three steps: three across, or one under another.
    for (const [list, allowed] of [['.hero ol.parts > li', [1, 2, 5]], ['#how ol.steps > li', [1, 3]]] as const) {
      const rows = await page.locator(list).evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
      expect(allowed, `${list} at ${width}px`).toContain(rows);
      if (rows === 2) expect(await page.locator(list).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)).filter((t, _, all) => t === all[0]).length), `${list} at ${width}px`).toBe(3);
    }
  }
});

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`the demo video plays and loops by itself, muted, with no button, also with reduce motion = ${motion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto('/about/');
    const video = page.locator('.hero video');
    await expect(video).toBeVisible();
    await expect(video).toHaveAttribute('autoplay', '');
    expect(await video.evaluate((v: HTMLVideoElement) => v.muted && v.loop)).toBe(true);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused && v.currentTime > 0)).toBe(true);
    const t = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(t);
    expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
    // No Pause / Play button and no still picture, whatever the setting.
    await expect(page.locator('.demo-toggle, .demo-still')).toHaveCount(0);
    await expect(page.locator('.hero').getByRole('button')).toHaveCount(0);
    await expect(page.locator('.hero img.shot')).toHaveCount(0);
  });
}

test('the demo and the new sections fit a phone: no sideways scrolling', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/about/');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const video = (await page.locator('.hero video').boundingBox())!;
    expect(video.x).toBeGreaterThanOrEqual(16);
    expect(video.x + video.width).toBeLessThanOrEqual(width - 16 + 1);
    for (const id of ['how', 'safe', 'compare', 'trust', 'start']) {
      const b = (await page.locator(`#${id}`).boundingBox())!;
      expect(b.x + b.width, id).toBeLessThanOrEqual(width);
    }
  }
});

test('the steps, tiles and trust band make only claims the app and the Privacy page back', async ({ page }) => {
  await page.goto('/about/');
  // Not built, or not true: none of these may appear.
  for (const text of [/avatar/i, /presence/i, /per-person/i, /no account/i, /no sign-?in/i, /two clicks/i, /testimonial/i, /\d[\d,]*\+? (users|people|teams)/i]) {
    await expect(page.locator('main'), String(text)).not.toContainText(text);
  }
  const trust = page.locator('#trust');
  await expect(trust.locator('ul > li')).toHaveCount(4);
  await expect(trust.locator('ul > li strong')).toHaveText(['Free to use', 'Private by default', 'Works offline', 'Yours to keep or delete']);
  await expect(trust).toContainText('No limit on the number of cards, containers or boards');
  await expect(trust).toContainText('no ads');
  await expect(trust.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '../privacy/');
  // Sharing is by Google sign-in, so the steps say so.
  await expect(page.locator('#how')).toContainText('Sign in with Google');
});
