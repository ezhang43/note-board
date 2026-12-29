// Records the About page's demo: about/demo.webm and demo.mp4 (2400x1500), demo-small.webm and demo-small.mp4
// (1200x750, for phones), and the still picture shown while they load, about/board.webp (lossless).
//
//   node scripts/about-demo.mjs          (needs ffmpeg on the PATH; takes several minutes)
//   DEMO_FPS=10 node scripts/about-demo.mjs   (a rough, quick take, to check the steps)
//
// Sharpness comes first (owner request 2026-12-27: "absolutely pristine"). A browser's own screen recording is soft
// and drops pictures, so this doesn't use it. The app's clock is stopped, and moved on one sixtieth of a second at a
// time; after each move every animation is put exactly where it would be, and a lossless picture is taken at twice the
// size the clip is shown at (1200x750). So the clip has every picture, on time, however slow the computer is, and the
// only loss is in the last step, ffmpeg's, at a very high quality.
//
// It starts the app itself (vite, on this folder's test port) with made-up content (no personal data): the "Weekend in
// Lisbon" board, a project board, a week board, a main checklist, a week of calendar events, a few Journal days and a
// year of habits, on a pretend Wednesday, 16 September 2026. It prints when each part (board, more boards, side by side,
// Journal, Habits) begins: put those seconds in data-start in about/index.html.
// Not part of `npm test` or `npm run test:e2e`. Retake it when the app's look changes much.
// If the installed Chromium is a different version from Playwright's, set PW_CHROMIUM=/path/to/chromium.
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isGitWorktree, testPorts } from './test-ports.mjs';

const FPS = Number(process.env.DEMO_FPS || 60);
const SIZE = { width: 1200, height: 750 }; // as wide as --demo in src/site.css, so one app pixel is one page pixel
const NOW = new Date('2026-09-16T18:30:00');

// This folder's own dev port (as the browser tests use), so another worker's server is never reused.
const PORT = testPorts({ isWorktree: isGitWorktree(), folder: process.cwd(), env: process.env }).dev;
const out = fileURLToPath(new URL('../about/', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'about-demo-'));

// --- the demo boards (saved the way the app saves them: key note-board:v1, a workspace) ---
const item = (id, text, done = false, children = []) => ({ id, text, done, children });
const todo = (title, items, more = {}) => ({ kind: 'todo', color: 'butter', title, items, completedOpen: true, collapsed: false, x: 0, y: 0, w: null, h: null, ...more });
const note = (text, more = {}) => ({ kind: 'note', color: 'butter', text, collapsed: false, x: 0, y: 0, w: null, h: null, ...more });
const col = (id, title, x, color, cardIds) => ({ id, title, x, y: 0, w: 300, h: null, color, collapsed: false, cardIds });

const lisbon = {
  name: 'Weekend in Lisbon',
  snap: true,
  cards: {
    book: todo('To book', [
      item('b1', 'Book the flights', true),
      item('b2', 'Find a flat near Alfama', false, [item('b2a', 'Check the reviews'), item('b2b', 'Ask Sam about dates', true)]),
      item('b3', 'Renew passport', true),
    ]),
    pack: todo('Packing', [item('p1', 'Walking shoes'), item('p2', 'Light jacket'), item('p3', 'Camera charger')]),
    eat: todo('Places to eat', [item('e1', 'Pastéis de nata in Belém'), item('e2', 'Time Out Market'), item('e3', 'Seafood in Cais do Sodré')]),
    tram: note('Take tram 28 early, before the crowds.'),
    trip: todo('Day trip', [item('t1', 'Sintra palaces'), item('t2', 'Cascais beach'), item('t3', 'Train back by 6')]),
    maybe: todo('Maybe', [item('m1', 'Fado night in Alfama'), item('m2', 'Day at the aquarium')]),
    host: note('Ask the flat host about a late checkout.'),
  },
  columns: {
    c1: col('c1', 'Before we go', 0, 'periwinkle', ['book', 'pack']),
    c2: col('c2', 'Saturday', 330, 'sunflower', ['eat', 'tram']),
    c3: col('c3', 'Sunday', 660, 'mint', ['trip']),
    c4: col('c4', 'Ideas', 990, 'peach', ['maybe', 'host']),
  },
  order: ['c1', 'c2', 'c3', 'c4'],
};

// Two more boards, for other uses: work moving from left to right, and the days of a week.
const launch = {
  name: 'Spring launch',
  snap: true,
  cards: {
    site: todo('Website', [item('w1', 'Write the home page'), item('w2', 'Test it on a phone'), item('w3', 'Add the opening hours')]),
    mail: todo('Newsletter', [item('n1', 'Draft the first email'), item('n2', 'Pick a send date')]),
    labels: todo('Labels', [item('l1', 'Choose the paper', true), item('l2', 'Proofread the back')]),
    photos: note('Photos are due on Thursday. Priya has the camera.'),
    prices: todo('Price list', [item('r1', 'Check with Sam'), item('r2', 'Round to whole dollars', true)]),
    name: todo('Shop name', [item('s1', 'Vote on the top three', true), item('s2', 'Register it', true)]),
    date: todo('Launch day', [item('d1', 'Book the space', true), item('d2', 'Tell the neighbors', true)]),
  },
  columns: {
    k1: col('k1', 'To do', 0, 'sky', ['site', 'mail']),
    k2: col('k2', 'Doing', 330, 'tangerine', ['labels', 'photos']),
    k3: col('k3', 'Review', 660, 'lavender', ['prices']),
    k4: col('k4', 'Done', 990, 'grass', ['name', 'date']),
  },
  order: ['k1', 'k2', 'k3', 'k4'],
};
const weekDays = [
  ['Monday', 'sky', 'Work', [['Team meeting', true], ['Send the report', true]]],
  ['Tuesday', 'mint', 'Home', [['Groceries', true], ['Call the dentist', true]]],
  ['Wednesday', 'sunflower', 'Today', [['Lunch with Priya', true], ['Pay the rent'], ['Water the plants']]],
  ['Thursday', 'lavender', 'Work', [['Finish the slides'], ['Book a room']]],
  ['Friday', 'peach', 'Evening', [['Movie night'], ['Pack for Lisbon']]],
  ['Saturday', 'aqua', 'Out', [['Farmers market'], ['Long run']]],
  ['Sunday', 'rose', 'Slow day', [['Call Dad'], ['Cook for the week']]],
  ['Next week', 'sand', 'Not yet', [['Renew library card'], ['Fix the bike']]],
];
const week = {
  name: 'This week',
  snap: true,
  cards: Object.fromEntries(weekDays.map(([, , title, items], i) => [`w${i}`, todo(title, items.map(([text, done], n) => item(`w${i}-${n}`, text, done)))])),
  columns: Object.fromEntries(weekDays.map(([title, color], i) => [`d${i}`, { ...col(`d${i}`, title, (i % 4) * 330, color, [`w${i}`]), y: i < 4 ? 0 : 260 }])),
  order: weekDays.map((_, i) => `d${i}`),
};

const day = (back) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - back);
  return d;
};
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dateLine = (d) => `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-US', { month: 'short' })} ${d.getFullYear()}`;

const days = [
  'Slow evening. Made soup, called Dad, and planned Saturday’s walk through Alfama. Priya lent me her guidebook, so tomorrow I’ll mark the viewpoints and check the tram times.',
  'Good run before work. Sam is in for the weekend, so it’s four of us now.',
  'Rain all day. Read half the Lisbon guide and marked three viewpoints.',
  'Market in the morning, then a long lunch with Priya.',
];
const journal = {
  name: 'Journal',
  snap: true,
  cards: Object.fromEntries(days.map((text, i) => [`j${i}`, note(`${dateLine(day(i + 1))}\n\n${text}`, { y: i * 200 })])),
  columns: {},
  order: days.map((_, i) => `j${i}`),
};

// A steady made-up pattern: the same every time it is recorded.
let seed = 7;
const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const habit = (id, name, often, y, titleColor) => {
  const ticks = [];
  for (let back = 258; back >= 1; back--) if (chance() < (back < 3 ? 1 : often)) ticks.push(item(`${id}-${back}`, key(day(back)), true));
  return todo(name, ticks, { y, titleColor });
};
const habits = {
  name: 'Habits',
  snap: true,
  cards: {
    h1: habit('h1', 'Walk', 0.8, 0),
    h2: habit('h2', 'Read', 0.62, 300, 'ocean'),
    h3: habit('h3', 'Portuguese', 0.7, 600, 'violet'),
  },
  columns: {},
  order: ['h1', 'h2', 'h3'],
};

// The one list the Checklist button opens on the left, whichever board is open.
const checklist = {
  name: 'Main checklist',
  snap: true,
  cards: {
    main: todo('Checklist', [
      item('q1', 'Pay the electricity bill', true),
      item('q2', 'Email Sam the flat address'),
      item('q3', 'Buy a travel adapter', false, [item('q3a', 'Check the plug type', true), item('q3b', 'Get one for Priya too')]),
      item('q4', 'Return the library books'),
      item('q5', 'Book the car service'),
      item('q6', 'Order new running shoes'),
    ]),
  },
  columns: {},
  order: ['main'],
};

// The week in the calendar, as Google would send it. Short names, so each fits on one line of a narrow panel.
const event = (summary, date, from, to) => {
  const when = (time) => (time ? { dateTime: new Date(`2026-09-${date}T${time}:00`).toISOString() } : null);
  return { id: `e${date}${summary.length}`, summary, status: 'confirmed', organizer: { self: true }, reminders: { useDefault: true }, start: when(from) ?? { date: `2026-09-${date}` }, end: when(to) ?? { date: `2026-09-${date + 1}` } };
};
const events = [
  event('Stand-up', 14, '10:00', '11:00'),
  event('Dentist', 15, '15:00', '15:45'),
  event('Lunch, Priya', 16, '12:00', '13:00'),
  event('Book club', 16, '19:30', '21:00'),
  event('Slides', 17, '14:00', '15:00'),
  event('Movie night', 18, '20:00', '22:00'),
  event('Farmers market', 19),
  event('Call Dad', 20, '18:00', '18:30'),
];

const saved = {
  'note-board:v1': JSON.stringify({ version: 7, home: 'home', boards: { home: lisbon, launch, week, checklist, journal, habits } }),
  'note-board:view:v1': JSON.stringify({ panX: 24, panY: 70, zoom: 0.89 }),
  'note-board:theme': 'light',
  'note-board:tour-done': '1',
  // Just wide enough for the checklist and the calendar to leave two whole containers between them.
  'note-board:panel-widths': JSON.stringify({ checklist: 313 }),
  'note-board:calendar-width': JSON.stringify({ week: 313 }),
};
// The calendar shows only to someone signed in: this made-up person (src/sync/demo.ts), whose boards the app keeps under their own name.
const PERSON = 'Maya';

// --- in the page: the pointer (a picture of a page shows no mouse) and the animations ---
const inPage = ({ saved, person }) => {
  // Only the first time, so nothing done in the clip is put back.
  if (!localStorage.getItem('note-board:v1')) for (const [k, v] of Object.entries(saved)) for (const key of [k, `demo-${person.toLowerCase()}:${k}`]) localStorage.setItem(key, v);
  addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = '* { caret-animation: manual !important; }'; // the typing cursor stays lit instead of blinking at the wrong moments
    document.head.append(style);
    const el = document.createElement('div');
    el.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M2 2v22l6-5.5 4.5 9.5 4-2-4.5-9H20z" fill="#1c1b19" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    el.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))';
    document.body.append(el);
    window.__pointer = (x, y) => (el.style.transform = `translate(${x - 2}px, ${y - 2}px)`);
  });
  // Every CSS or script animation is held still and put where it would be `ms` after it began.
  const began = new Map();
  window.__animate = (now) => {
    for (const a of document.getAnimations()) {
      if (!began.has(a)) {
        began.set(a, now);
        a.pause();
      }
      const at = now - began.get(a);
      if (at >= a.effect.getComputedTiming().endTime) a.finish();
      else a.currentTime = at;
    }
  };
};

// --- the server ---
// Node runs vite directly (not through npx), so killing it at the end stops the server itself.
const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const server = spawn(process.execPath, [vite, '--port', String(PORT), '--strictPort'], { stdio: process.env.DEMO_DEBUG ? 'inherit' : 'ignore' });
const base = `http://localhost:${PORT}/`;

const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

async function record() {
  // Windows smooths letters with colored edges, which a picture keeps; this gives plain gray ones on every computer.
  const browser = await chromium.launch({ args: ['--disable-lcd-text', '--force-color-profile=srgb'], executablePath: process.env.PW_CHROMIUM || undefined });
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 2, colorScheme: 'light' });
  await context.addInitScript(inPage, { saved, person: PERSON });
  await context.route('**/__calendar/calendar/v3/calendars/primary/events*', (route) => route.fulfill({ json: { items: events } }));
  await context.clock.install({ time: NOW });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await page.goto(`${base}?demo-user=${PERSON}`);
  await page.locator('[data-card-id="host"]').waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.clock.pauseAt(new Date(NOW.getTime() + 60_000));

  // One picture: move the clock on, settle the animations, save it. A picture the same as the one before costs nothing.
  let frames = 0;
  let clock = 0;
  let last = null;
  const path = (n) => join(work, `f${String(n).padStart(5, '0')}.png`);
  const png = (data) => Buffer.from(data, 'base64');
  const frame = async () => {
    const to = Math.round(((frames + 1) * 1000) / FPS);
    await page.clock.runFor(to - clock);
    clock = to;
    await page.evaluate((now) => window.__animate(now), clock);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, clip: { x: 0, y: 0, ...SIZE, scale: 2 } });
    if (last && last.data === data) linkSync(last.file, path(frames));
    else {
      last = { data, file: path(frames) };
      writeFileSync(last.file, png(data));
      // Without the scale above the browser quietly hands back single-size pictures, which look soft: stop at once.
      if (png(data).readUInt32BE(16) !== SIZE.width * 2) throw new Error('The pictures are not double size');
    }
    frames++;
  };
  const wait = async (ms) => {
    for (let n = Math.round((ms * FPS) / 1000); n > 0; n--) await frame();
  };

  // The drawn pointer and the real mouse move together, so whatever is under it lights up as it does for a person.
  let at = { x: 800, y: 640 };
  const point = async (p) => {
    await page.evaluate(({ x, y }) => window.__pointer(x, y), p);
    await page.mouse.move(p.x, p.y);
  };
  const glide = async (to, ms = 650) => {
    const from = at;
    const steps = Math.max(1, Math.round((ms * FPS) / 1000));
    for (let i = 1; i <= steps; i++) {
      const k = ease(i / steps);
      at = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
      await point(at);
      await frame();
    }
    at = to;
  };
  const centre = async (locator, dx = 0) => {
    const b = await locator.boundingBox();
    return { x: b.x + b.width / 2 + dx, y: b.y + b.height / 2 };
  };
  const press = async (hold = 90) => {
    await page.mouse.down();
    await wait(hold);
    await page.mouse.up();
  };
  const click = async (locator, ms, dx) => {
    await glide(await centre(locator, dx), ms);
    await wait(120);
    await press();
  };
  const type = async (text, each = 55) => {
    for (const c of text) {
      await page.keyboard.type(c);
      await wait(c === ' ' ? each * 1.4 : each);
    }
  };
  const seconds = () => (frames / FPS).toFixed(1);

  await point(at);
  const parts = {};

  // 1. The board. Tick an item: it stays in place, struck through. Clean up then sends it to the Completed panel.
  parts.board = seconds();
  const row = (id) => page.locator(`[data-item-id="${id}"]`);
  await wait(700);
  await click(row('p2').getByRole('checkbox'), 750);
  await wait(700);
  await click(page.locator('[data-card-id="pack"]').getByRole('button', { name: 'Clean up' }), 450);
  await wait(700);

  // Type a new item. The pointer moves off the words first, or it would cover the ones typed under it.
  const charger = row('p3').locator('textarea');
  await click(charger, 500, -20);
  const under = await centre(charger, 60);
  await glide({ x: under.x, y: under.y + 90 }, 350);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await wait(200);
  await type('Rain poncho');
  await wait(350);

  // Drag a note out of Ideas and into Sunday.
  const card = await page.locator('[data-card-id="host"]').boundingBox();
  await glide({ x: card.x + 60, y: card.y + 16 }, 800);
  await wait(120);
  await page.mouse.down();
  await wait(120);
  const trip = await page.locator('[data-card-id="trip"]').boundingBox();
  await glide({ x: trip.x + 60, y: trip.y + trip.height + 26 }, 900);
  await wait(250);
  await page.mouse.up();
  await wait(650);

  // Fold a container away and open it again.
  const fold = page.locator('[data-col-id="c2"]');
  await click(fold.getByRole('button', { name: 'Collapse container' }), 600);
  await wait(650);
  await press();
  await wait(650);

  // 2. More boards: a project, then the week, then back to the trip, each picked from the Boards menu.
  const boards = page.getByRole('button', { name: 'Boards', exact: true });
  const open = async (name, ms) => {
    await click(boards, ms);
    parts.boards ??= seconds();
    await wait(300);
    await click(page.getByRole('menu', { name: 'Boards' }).getByRole('menuitem', { name, exact: true }), 420, -40);
  };
  await open('Spring launch', 800);
  await wait(900);
  // The work moves on: Labels goes from Doing to Review.
  const labels = await page.locator('[data-card-id="labels"]').boundingBox();
  await glide({ x: labels.x + 90, y: labels.y + 16 }, 650);
  await wait(100);
  await page.mouse.down();
  await wait(100);
  const prices = await page.locator('[data-card-id="prices"]').boundingBox();
  await glide({ x: prices.x + 90, y: prices.y + prices.height + 26 }, 750);
  await wait(200);
  await page.mouse.up();
  await wait(700);
  await open('This week', 750);
  await wait(800);
  await click(row('w2-1').getByRole('checkbox'), 600);
  await wait(150);
  await click(row('w2-2').getByRole('checkbox'), 250);
  await wait(800);
  await open('Weekend in Lisbon', 700);
  await wait(500);

  // 3. Side by side: the main checklist on the left and the calendar on the right, open together, with the board still usable between them.
  const dock = page.locator('.corner-controls');
  await click(dock.getByRole('button', { name: 'Checklist', exact: true }), 700);
  parts.side = seconds();
  await wait(700);
  await click(dock.getByRole('button', { name: 'Google Calendar', exact: true }), 500);
  const calendar = page.getByRole('complementary', { name: 'Google Calendar' });
  await calendar.getByText('Movie night').waitFor(); // the events are there before the next picture, so no empty week flashes by
  await wait(1100);
  await click(row('q2').getByRole('checkbox'), 750);
  await wait(500);
  await click(row('t2').getByRole('checkbox'), 600);
  await wait(500);
  await click(calendar.getByText('Movie night'), 700);
  await wait(1500);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Escape'); // the event's card, the calendar, the checklist, then the selected card on the board
    await wait(250);
  }

  // 4. The Journal: today's page, written beside the board, over the earlier days.
  await click(dock.getByRole('button', { name: 'Journal', exact: true }), 700);
  parts.journal = seconds();
  await wait(800);
  await type('Flat booked, two streets from the ', 42);
  await page.keyboard.press('Control+b');
  await type('best view in Alfama', 42);
  await page.keyboard.press('Control+b');
  await type('.', 42);
  await page.keyboard.press('Enter');
  await wait(180);
  await type('- Sam brings the camera', 42);
  await page.keyboard.press('Enter');
  await type('Dinner by the river on Sunday', 42);
  await wait(500);
  const panel = page.getByRole('complementary', { name: 'Journal' });
  // An earlier day opens in place.
  await click(panel.locator('.journal-row').first().getByRole('button').first(), 700);
  await wait(1300);

  // 5. Habits: tick today, then look back over the month and the year.
  await click(dock.getByRole('button', { name: 'Habits', exact: true }), 700);
  parts.habits = seconds();
  await wait(700);
  const habitsPanel = page.getByRole('complementary', { name: 'Habits' });
  for (let i = 0; i < 3; i++) {
    await click(habitsPanel.locator('.habit').nth(i).locator('.habit-day[aria-current="date"]'), i ? 260 : 600);
    await wait(140);
  }
  await wait(900);
  const view = habitsPanel.getByRole('group', { name: 'View' });
  await click(view.getByRole('button', { name: 'Month', exact: true }), 650);
  await wait(1700);
  await click(view.getByRole('button', { name: 'Year', exact: true }), 350);
  await wait(1900);
  await click(habitsPanel.getByRole('button', { name: /close/i }), 500);
  await wait(500);

  // The end fades into the very first picture, so the loop has no jump.
  await page.evaluate((src) => {
    const img = document.createElement('img');
    img.id = 'first-picture';
    img.src = src;
    img.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:100000;pointer-events:none;opacity:0';
    document.body.append(img);
    return img.decode();
  }, `data:image/png;base64,${readFileSync(path(0), 'base64')}`);
  const fade = Math.round(FPS * 0.45);
  for (let i = 1; i <= fade; i++) {
    await page.evaluate((o) => (document.getElementById('first-picture').style.opacity = o), i / fade);
    await frame();
  }

  console.log('parts begin at', parts, 'and the clip runs', seconds(), 's');
  await browser.close();
  return frames;
}

try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(base)).ok) break;
    } catch {}
    if (i > 120) throw new Error('The app did not start');
    await new Promise((r) => setTimeout(r, 500));
  }
  mkdirSync(out, { recursive: true });
  await record();
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  const pictures = ['-framerate', String(FPS), '-i', join(work, 'f%05d.png'), '-an'];
  // The colors are turned into a video's the way every player turns them back (BT.709), rounded with care, so honey stays honey.
  const filter = (width, color) => ['-vf', `scale=${width}:-2:flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp:out_color_matrix=bt709:out_range=tv,format=${color}`, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
  const vp9 = (crf) => ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', crf, '-deadline', 'good', '-cpu-used', '2', '-row-mt', '1', '-g', '240'];
  const h264 = (crf) => ['-c:v', 'libx264', '-preset', 'slow', '-crf', crf, '-g', '240', '-movflags', '+faststart'];
  ffmpeg('-i', join(work, 'f00000.png'), '-lossless', '1', '-q:v', '100', `${out}board.webp`);
  // Most videos keep color at half the detail of brightness (yuv420p), which dulls thin colored lines. The big WebM keeps
  // it all (yuv444p, VP9 profile 1: Chrome, Edge, Firefox). Safari can't play that, and gets the MP4.
  ffmpeg(...pictures, ...filter(2400, 'yuv444p'), ...vp9('14'), '-profile:v', '1', `${out}demo.webm`);
  ffmpeg(...pictures, ...filter(2400, 'yuv420p'), ...h264('12'), `${out}demo.mp4`);
  ffmpeg(...pictures, ...filter(1200, 'yuv420p'), ...vp9('17'), `${out}demo-small.webm`);
  ffmpeg(...pictures, ...filter(1200, 'yuv420p'), ...h264('15'), `${out}demo-small.mp4`);
  for (const f of ['board.webp', 'demo.webm', 'demo.mp4', 'demo-small.webm', 'demo-small.mp4']) console.log(`saved about/${f}`, Math.round(statSync(`${out}${f}`).size / 1024), 'KB');
} finally {
  server.kill();
  if (process.env.DEMO_KEEP) console.log('pictures kept in', work);
  else rmSync(work, { recursive: true, force: true });
}
