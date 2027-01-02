// Makes the app icon PNGs in public/ from public/busyants-icon.svg. Run once after changing the icon:
//   node scripts/make-icons.mjs
// The files carry the app's name (they were icon-*.png before the ant): a new file name is what
// makes installed apps, home screens and browser tabs fetch the picture again instead of keeping
// an old one. If the icon changes again, give the files new names (and update index.html,
// manifest.webmanifest and the toolbar logo).
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const svg = readFileSync(new URL('../public/busyants-icon.svg', import.meta.url), 'utf8');
// "Maskable" icon: Windows and Android may crop it to a circle or squircle, so the
// background fills the whole square and the ant shrinks into the safe middle area.
const maskable = svg
  .replace('rx="112"', 'rx="0"')
  .replace('<g id="art" ', '<g id="art" transform="translate(51.2 51.2) scale(0.8)" ');
// iPhone / iPad home screen: a square picture (the system rounds the corners itself; see-through
// corners would show black).
const square = svg.replace('rx="112"', 'rx="0"');

// The shortcuts shown when the app's icon is held (manifest.webmanifest): the same drawings as the app's own
// buttons (src/components/icons.tsx), brown on a honey circle.
const shortcut = (/** @type {string} */ drawing) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="24" fill="#FFCF3F"/>` +
  `<g transform="translate(12 12)" fill="none" stroke="#3A2614" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${drawing}</g></svg>`;
const brainDump = shortcut('<path d="M4 6h8M4 12h5M4 18h8"/><path d="M17 4v6M14 7h6M17 14v6M14 17h6"/>');
const checklist = shortcut(
  '<path d="M9 4H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2"/><rect x="9" y="2.5" width="6" height="3" rx="1"/>' +
    '<path d="M8.5 11l1.2 1.2 2.1-2.4M8.5 16l1.2 1.2 2.1-2.4M14 11h2M14 16h2"/>',
);
const journal = shortcut('<path d="M6 3.5h11.5a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z"/><path d="M4 17.5a2 2 0 0 1 2-2h12.5M9 8h6"/>');

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, source, size] of [
  ['busyants-192.png', svg, 192],
  ['busyants-512.png', svg, 512],
  ['busyants-maskable-512.png', maskable, 512],
  ['busyants-apple-180.png', square, 180],
  ['busyants-brain-dump-192.png', brainDump, 192],
  ['busyants-checklist-192.png', checklist, 192],
  ['busyants-journal-192.png', journal, 192],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${source}`,
  );
  await page.screenshot({ path: `public/${file}`, omitBackground: true });
}
await browser.close();
