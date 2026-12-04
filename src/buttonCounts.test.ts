// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COUNTED_BUTTONS,
  countedButtonName,
  isPublishedLocation,
  startButtonCounts,
  type GoatCounterEvent,
} from './buttonCounts';
import { goatcounterLoader } from '../scripts/goatcounter';

const PUBLISHED = { hostname: 'ezhang43.github.io', pathname: '/note-board/' };

function makeButton(attrs: Record<string, string> = {}, text = ''): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  for (const [k, v] of Object.entries(attrs)) btn.setAttribute(k, v);
  if (text) btn.textContent = text;
  return btn;
}

describe('button-use counts (job 379)', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.();
    document.body.innerHTML = '';
  });

  function startOnPublished(count = vi.fn<(e: GoatCounterEvent) => void>()) {
    const win = { goatcounter: { count } };
    const stop = startButtonCounts({ dev: false, location: PUBLISHED, doc: document, win });
    cleanups.push(stop);
    return { count, win, stop };
  }

  it('matches the published site address the same way scripts/goatcounter.ts does', () => {
    expect(isPublishedLocation({ hostname: 'ezhang43.github.io', pathname: '/note-board/' })).toBe(true);
    expect(isPublishedLocation({ hostname: 'ezhang43.github.io', pathname: '/note-board/index.html' })).toBe(true);
    expect(isPublishedLocation({ hostname: 'ezhang43.github.io', pathname: '/other-site/' })).toBe(false);
    for (const hostname of ['localhost', '127.0.0.1', '192.168.1.5', 'example.com', 'ezhang43.github.io.evil.com']) {
      expect(isPublishedLocation({ hostname, pathname: '/note-board/' }), hostname).toBe(false);
    }
    // Keeps scripts/goatcounter.ts and src/buttonCounts.ts locked to the same address.
    expect(goatcounterLoader).toContain("location.hostname==='ezhang43.github.io'");
    expect(goatcounterLoader).toContain("location.pathname.indexOf('/note-board/')===0");
  });

  it('counts every allowlisted button name via aria-label and sends only path, title and event:true', () => {
    const { count } = startOnPublished();
    for (const name of COUNTED_BUTTONS) {
      const btn = makeButton({ 'aria-label': name });
      document.body.append(btn);
      btn.click();
    }
    expect(count.mock.calls.map(([arg]) => arg)).toEqual(
      COUNTED_BUTTONS.map((name) => ({ path: name, title: name, event: true })),
    );
  });

  it('counts pressing Note via a nested icon/span child and sends exactly the Note event', () => {
    const { count } = startOnPublished();
    const btn = makeButton({ 'aria-label': 'Note' });
    const label = document.createElement('span');
    label.textContent = 'Note';
    btn.append(label);
    document.body.append(btn);

    label.click();
    expect(count).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledWith({ path: 'Note', title: 'Note', event: true });
  });

  it('supports stable data-count names on allowlisted buttons and drops non-allowlisted data-count', () => {
    const { count } = startOnPublished();
    const allowed = makeButton({ 'data-count': 'Brain dump', 'aria-label': 'Something else' });
    const blocked = makeButton({ 'data-count': 'Secret board name' });
    document.body.append(allowed, blocked);

    allowed.click();
    blocked.click();
    expect(count.mock.calls).toEqual([[{ path: 'Brain dump', title: 'Brain dump', event: true }]]);
  });

  it('maps existing toolbar/dock/phone aria-labels and chrome text to canonical allowlist names', () => {
    const { count } = startOnPublished();

    const toolbar = document.createElement('header');
    toolbar.className = 'toolbar';
    const desktopAliases = [
      makeButton({ 'aria-label': 'New container' }),
      makeButton({ 'aria-label': 'Undo (Ctrl+Z)' }),
      makeButton({ 'aria-label': 'Redo (Ctrl+Y)' }),
      makeButton({ 'aria-label': 'Color of selected cards and containers' }),
      makeButton({}, 'Arrange'),
      makeButton({}, 'File'),
      makeButton({}, 'Feedback'),
    ];
    toolbar.append(...desktopAliases);

    const dock = document.createElement('div');
    dock.className = 'corner-controls';
    const dockTools = document.createElement('div');
    dockTools.className = 'dock-tools';
    const timerIdle = makeButton({ 'aria-label': 'Focus timer' });
    const timerRunning = makeButton({ 'aria-label': 'Focus timer, 18:42 left' });
    const checklistPanel = makeButton({ 'aria-label': 'Checklist', 'aria-pressed': 'false' });
    const calendar = makeButton({ 'aria-label': 'Google Calendar' });
    dockTools.append(timerIdle, timerRunning, checklistPanel, calendar);
    dock.append(dockTools);

    const phoneWrap = document.createElement('div');
    phoneWrap.className = 'phone-bar-wrap';
    const phoneTiles = document.createElement('div');
    phoneTiles.className = 'phone-tiles';
    const phoneSearch = makeButton({}, 'Search');
    const phoneShare = makeButton({}, 'Share');
    const phoneHistory = makeButton({ 'aria-label': 'Version history' }, 'History');
    const phoneChecklistPanel = makeButton({ 'aria-label': 'Checklist', 'aria-pressed': 'false' }, 'Checklist');
    phoneTiles.append(phoneSearch, phoneShare, phoneHistory, phoneChecklistPanel);
    phoneWrap.append(phoneTiles);

    document.body.append(toolbar, dock, phoneWrap);

    for (const btn of [
      ...desktopAliases,
      timerIdle,
      timerRunning,
      checklistPanel,
      calendar,
      phoneSearch,
      phoneShare,
      phoneHistory,
      phoneChecklistPanel,
    ]) {
      btn.click();
    }

    expect(count.mock.calls.map(([e]) => e.path)).toEqual([
      'Container',
      'Undo',
      'Redo',
      'Color',
      'Arrange',
      'File',
      'Feedback',
      'Timer',
      'Timer',
      'Checklist panel',
      'Calendar',
      'Search',
      'Share',
      'Version history',
      'Checklist panel',
    ]);
  });

  it('never counts non-allowlisted buttons, disabled buttons, inputs, or card/board text', () => {
    const { count } = startOnPublished();

    // Non-allowlisted buttons (catches mutation: counting any aria-label)
    const otherBtn = makeButton({ 'aria-label': 'Delete card' });
    const zoomIn = makeButton({ 'aria-label': 'Zoom in' });
    const shortcuts = makeButton({ 'aria-label': 'Keyboard shortcuts' });
    const disabledUndo = makeButton({ 'aria-label': 'Undo (Ctrl+Z)', 'aria-disabled': 'true' });

    // Non-button elements whose aria-label matches an allowlisted name (like a Note card <article> or Checklist <aside>)
    const noteCard = document.createElement('article');
    noteCard.setAttribute('data-card-id', 'c1');
    noteCard.setAttribute('aria-label', 'Note');
    const textarea = document.createElement('textarea');
    textarea.setAttribute('aria-label', 'Note text');
    textarea.value = 'Top secret salary details';
    const cardButton = makeButton({ 'aria-label': 'Note' }, 'Top secret salary details');
    noteCard.append(textarea, cardButton);

    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Note');
    input.value = 'Private board name';

    const checklistAside = document.createElement('aside');
    checklistAside.setAttribute('aria-label', 'Checklist');
    const insideAside = document.createElement('p');
    insideAside.textContent = 'Buy milk';
    checklistAside.append(insideAside);

    // A user's board named after an allowlisted button in the Boards menu must never count.
    const toolbar = document.createElement('header');
    toolbar.className = 'toolbar';
    const boardsList = document.createElement('div');
    boardsList.className = 'boards-list';
    const userBoard = makeButton({ role: 'menuitem', class: 'boards-open' }, 'File');
    boardsList.append(userBoard);
    toolbar.append(boardsList);

    document.body.append(otherBtn, zoomIn, shortcuts, disabledUndo, noteCard, input, checklistAside, toolbar);

    otherBtn.click();
    zoomIn.click();
    shortcuts.click();
    disabledUndo.click();
    noteCard.click();
    textarea.click();
    cardButton.click();
    input.click();
    insideAside.click();
    userBoard.click();

    expect(count).not.toHaveBeenCalled();
  });

  it('does not crash when window.goatcounter is missing or count throws', () => {
    const stopMissing = startButtonCounts({ dev: false, location: PUBLISHED, doc: document, win: {} });
    cleanups.push(stopMissing);
    const btn = makeButton({ 'aria-label': 'Note' });
    document.body.append(btn);
    expect(() => btn.click()).not.toThrow();
    stopMissing();

    const stopThrowing = startButtonCounts({
      dev: false,
      location: PUBLISHED,
      doc: document,
      win: {
        goatcounter: {
          count: () => {
            throw new Error('blocked');
          },
        },
      },
    });
    cleanups.push(stopThrowing);
    expect(() => btn.click()).not.toThrow();
  });

  it('sends nothing in dev and nothing off the published address', () => {
    const btn = makeButton({ 'aria-label': 'Note' });
    document.body.append(btn);

    const devCount = vi.fn();
    cleanups.push(startButtonCounts({ dev: true, location: PUBLISHED, doc: document, win: { goatcounter: { count: devCount } } }));
    btn.click();
    expect(devCount).not.toHaveBeenCalled();

    const localCount = vi.fn();
    cleanups.push(
      startButtonCounts({
        dev: false,
        location: { hostname: 'localhost', pathname: '/note-board/' },
        doc: document,
        win: { goatcounter: { count: localCount } },
      }),
    );
    btn.click();
    expect(localCount).not.toHaveBeenCalled();

    const otherPathCount = vi.fn();
    cleanups.push(
      startButtonCounts({
        dev: false,
        location: { hostname: 'ezhang43.github.io', pathname: '/other-repo/' },
        doc: document,
        win: { goatcounter: { count: otherPathCount } },
      }),
    );
    btn.click();
    expect(otherPathCount).not.toHaveBeenCalled();
  });

  it('ignores non-element targets and returns null cleanly', () => {
    expect(countedButtonName(null)).toBeNull();
    expect(countedButtonName(window)).toBeNull();
  });
});
