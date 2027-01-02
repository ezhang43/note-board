import { launchFrom } from '../src/model/launch';
import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';

// The published site: only a sign-in screen until the owner signs in, and it opens offline.

test('the PDF reader is published under /note-board/ and kept out of the first load (job 28)', async ({ page, request }) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  expect(asked.filter((u) => /\/assets\/pdf/.test(u))).toEqual([]);

  // The app asks for pdf.js's worker at its /note-board/ address, and it is served as a script
  // (a module worker refuses anything else).
  const worker = readdirSync('dist/assets').find((f) => /^pdf\.worker\.min-.*\.mjs$/.test(f));
  expect(worker).toBeTruthy();
  const pointer = readdirSync('dist/assets').filter((f) => f.endsWith('.js')).map((f) => readFileSync(`dist/assets/${f}`, 'utf8'));
  expect(pointer.some((js) => js.includes(`"/note-board/assets/${worker}"`) || js.includes(`\`/note-board/assets/${worker}\``))).toBe(true);
  const res = await request.get(`assets/${worker}`);
  expect(res.ok()).toBe(true);
  expect(res.headers()['content-type']).toMatch(/javascript/);
});

test('shows only a sign-in screen to someone who is not signed in', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.locator('header.toolbar')).toHaveCount(0);
  await expect(page.getByTestId('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('opens without internet after one visit online', async ({ page, context, browserName }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  // Wait until the offline copy is running and has saved this visit's files.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() => page.evaluate(async () => (await (await caches.open('busyants-v6')).keys()).length))
    .toBeGreaterThan(2);

  // Playwright's WebKit can't fake offline for a page with a service worker (it blocks requests
  // before the worker sees them; the worker itself answers from its saved copy). Checked up to here.
  test.skip(browserName === 'webkit', "Playwright's WebKit can't fake offline past a service worker");
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await context.setOffline(false);
});

test('can be installed as an app (manifest and icons)', async ({ page, request }) => {
  await page.goto('./');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifestUrl = new URL(href!, page.url()).href;
  expect(manifestUrl).toBe(new URL('manifest.webmanifest', page.url()).href);

  const manifest = await (await request.get(manifestUrl)).json();
  expect(manifest.name).toBe('BusyAnts');
  expect(manifest.display).toBe('standalone');
  expect(new URL(manifest.start_url, manifestUrl).href).toBe(page.url());

  // Windows needs a 192px and a 512px icon; each must load as a picture.
  for (const icon of manifest.icons) {
    const res = await request.get(new URL(icon.src, manifestUrl).href);
    expect(res.ok()).toBe(true);
    expect(res.headers()['content-type']).toContain('image/png');
  }
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(
    expect.arrayContaining(['192x192', '512x512']),
  );
});

test('has the three icon shortcuts and is in Android’s share list, as the browser reads the manifest', async ({ page, request }) => {
  await page.goto('./');
  const cdp = await page.context().newCDPSession(page);
  const read = (await cdp.send('Page.getAppManifest')) as { url: string; data?: string; errors: unknown[] };
  expect(read.errors).toEqual([]);
  const manifest = JSON.parse(read.data!);

  // Chrome on Android shows three at most.
  expect(manifest.shortcuts.map((s: { name: string }) => s.name)).toEqual(['Brain dump', 'Checklist', 'Journal']);
  for (const s of manifest.shortcuts) {
    const url = new URL(s.url, read.url);
    expect(url.href.startsWith(page.url()), s.url).toBe(true);
    expect(launchFrom(url.search), s.url).not.toBeNull();
    const icon = await request.get(new URL(s.icons[0].src, read.url).href);
    expect(icon.headers()['content-type'], s.icons[0].src).toContain('image/png');
  }

  const { action, method, params } = manifest.share_target;
  expect(new URL(action, read.url).href).toBe(page.url());
  expect(method).toBe('GET');
  const sent = new URLSearchParams({ [params.title]: 'Ant facts', [params.text]: 'https://example.com/ants', [params.url]: '' });
  expect(launchFrom(`?${sent}`)).toEqual({ share: { title: 'Ant facts', text: 'https://example.com/ants', url: '' } });
});

test('something shared while signed out, or without internet, is kept until signing in', async ({ page, context, browserName }) => {
  await page.goto('./?share-title=&share-text=Buy+milk&share-url=');
  await expect(page.getByText('Sign in to add what you shared.')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() => page.evaluate(async () => (await (await caches.open('busyants-v6')).keys()).length))
    .toBeGreaterThan(2);
  test.skip(browserName === 'webkit', "Playwright's WebKit can't fake offline past a service worker");
  await context.setOffline(true);
  await page.goto('./?share-title=&share-text=Call+mom&share-url=');
  await expect(page.getByText('Sign in to add what you shared.')).toBeVisible();
  expect(page.url()).toContain('share-text=Call+mom');
  await context.setOffline(false);
});

test('the ant icon has new file names, so installed apps and browser tabs drop the old cached icon', async ({ page, request }) => {
  await page.goto('./');
  const manifest = await (await request.get(new URL('manifest.webmanifest', page.url()).href)).json();
  const files = [
    ...manifest.icons.map((i: { src: string }) => i.src),
    await page.locator('link[rel="icon"]').getAttribute('href'),
    await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'),
  ].filter(Boolean) as string[];
  for (const f of files) {
    expect(f).toMatch(/busyants-[\w-]+\.(png|svg)$/);
    const res = await request.get(new URL(f, page.url()).href);
    expect(res.ok(), f).toBe(true);
    expect(res.headers()['content-type']).toMatch(/image\/(png|svg\+xml)/);
  }
  // The old names are gone, so nothing can show the old picture by mistake.
  for (const old of ['icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
    const res = await request.get(new URL(old, page.url()).href);
    expect(res.headers()['content-type'] ?? '', old).not.toMatch(/image/);
  }
});

test('a new version of the offline copy clears out the old one (so new icons show)', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // An old version's offline copy is still there when a new version of the worker starts.
  await page.evaluate(async () => {
    await (await caches.open('note-board-v1')).put('/old', new Response('old'));
    await (await navigator.serviceWorker.getRegistration())?.unregister();
  });
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).includes('note-board-v1'))).toBe(false);
});

test('a new build of the page clears the old build’s saved files, and the site still opens offline (review 181 C-M3)', async ({ page, context, browserName }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('busyants-v6')).keys()).length)).toBeGreaterThan(2);
  // Pretend the saved copy is of an older build: its page differs and it left a built file behind (and a font).
  await page.evaluate(async () => {
    const cache = await caches.open('busyants-v6');
    const base = new URL('./', location.href).href;
    await cache.put(base, new Response('<html>an older build</html>'));
    await cache.put(`${base}assets/stale-0old0.js`, new Response('old'));
    await cache.put('https://fonts.gstatic.com/stale.woff2', new Response('font'));
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  const kept = () => page.evaluate(async () => (await (await caches.open('busyants-v6')).keys()).map((r) => r.url));
  await expect.poll(async () => (await kept()).some((u) => /\/assets\//.test(u) && !u.includes('stale-0old0'))).toBe(true); // this build's own files were saved again
  expect((await kept()).filter((u) => u.includes('stale-0old0'))).toEqual([]);
  expect(await kept()).toContain('https://fonts.gstatic.com/stale.woff2');
  test.skip(browserName === 'webkit', "Playwright's WebKit can't fake offline past a service worker");
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await context.setOffline(false);
});

test('a changed manifest reaches someone who already has the app, and the saved one is used offline', async ({ page, context, browserName }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => !!navigator.serviceWorker.controller && (await (await caches.open('busyants-v6')).keys()).length > 2)).toBe(true);
  // Pretend the saved copy is of an older version of the app.
  await page.evaluate(async () => (await caches.open('busyants-v6')).put(new URL('manifest.webmanifest', location.href).href, new Response('{"name":"Older"}')));
  const name = () => page.evaluate(async () => (await (await fetch('manifest.webmanifest')).json()).name);
  expect(await name()).toBe('BusyAnts');
  test.skip(browserName === 'webkit', "Playwright's WebKit can't fake offline past a service worker");
  await context.setOffline(true);
  expect(await name()).toBe('BusyAnts');
  await context.setOffline(false);
});

test('a share link opened before signing in says a board was shared, and keeps the link for after (owner request: editing together)', async ({ page }) => {
  await page.goto('./?join=sabc123.k3y');
  await expect(page.getByText('Sign in to open the board shared with you.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('join')).toBe('sabc123.k3y');
});
