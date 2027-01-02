import { createContext, use, useSyncExternalStore } from 'react';
import { collab } from '../sync/collabSession';
import { demoStorage, demoUser } from '../sync/demo';
import { watchScreen, type DragState, type Needs, type StillState } from './screenWatch';
import { createStore, type AppState } from './store';
import { viewOnly } from '../model/sharing';
import { trying } from '../model/trialKey';
import { trialStorage } from '../model/trialStorage';

/** True when running on the dedicated signed-out public page (`p/index.html`): never touches localStorage. */
const isPublicPage = () => typeof document !== 'undefined' && document.documentElement.dataset.publicPage === '1';

function browserStorage() {
  if (isPublicPage()) return null;
  try {
    // Running locally with ?demo-user=: each demo person keeps their own boards on this device.
    const demo = demoUser();
    if (demo) return demoStorage(window.localStorage, demo);
    // ?try: a board tried before signing in is kept apart from any account's boards on this device.
    return trying() ? trialStorage(window.localStorage) : window.localStorage;
  } catch {
    return null;
  }
}

/** The one store the app uses. */
export const appStore = createStore(browserStorage());
// The save on this device couldn't be read: say what happened to it (job #160).
if (appStore.startNote) collab.setNotice(appStore.startNote);

/**
 * Puts the light / dark choice and the color theme on the page (<html data-theme data-color-theme>), so the stylesheet can switch
 * colours everywhere, the sign-in screen included; also tints the browser / app title bar.
 */
function showTheme() {
  const { theme, colorTheme } = appStore.getState().view;
  const root = document.documentElement;
  if (root.dataset.theme === theme && root.dataset.colorTheme === colorTheme) return;
  root.dataset.theme = theme;
  root.dataset.colorTheme = colorTheme;
  tintFrame();
}
/** The window's own bar takes the board's color (a phone's status bar the top bar's), read from the stylesheet so it is defined once. */
function tintFrame() {
  const frame = getComputedStyle(document.documentElement).getPropertyValue('--frame-bg').trim().toUpperCase();
  if (frame) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', frame);
}
if (typeof document !== 'undefined') {
  showTheme();
  appStore.subscribe(showTheme);
  window.addEventListener('load', tintFrame); // the stylesheet may come in after this code
  window.matchMedia('(max-width: 599px)').addEventListener('change', tintFrame); // a phone turned on its side (tokens.css: --frame-bg)
}

/**
 * The state as the screen shows it: while an old version is being looked at (version history),
 * its board stands in for the real one, which is left untouched.
 */
let shownFor: AppState | null = null;
let shown: AppState | null = null;
function shownState(): AppState {
  const s = appStore.getState();
  if (!s.ui.preview) return s;
  if (shownFor !== s) {
    shownFor = s;
    shown = { ...s, board: s.ui.preview.board };
  }
  return shown!;
}

/**
 * The board a part of the screen shows, when it isn't the open one (the Checklist panel shows the
 * Main checklist board, owner request 2026-11-12): inside it, `useAppState` reads that board as
 * `board`, and `storeOfCard` gives the store that changes it.
 */
export const BoardScope = createContext<string | null>(null);

/** Tells each part of the screen only about the changes it needs (screenWatch.ts): speed on big boards. */
const screen = watchScreen(appStore);

function useShown<T>(needs: Needs, select: (s: AppState) => T): T {
  const scope = use(BoardScope);
  return useSyncExternalStore(screen[needs], () => select(scope ? appStore.storeFor(scope).getState() : shownState()));
}

/**
 * Read part of the app state in a component; re-renders when that part changes. Not for where the board
 * is, its zoom, or the block being dragged, which change many times a second: those have their own two below.
 */
export const useAppState = <T>(select: (s: StillState) => T): T => useShown('still', select);
/** The same, for the few parts that show a block being dragged. */
export const useDragState = <T>(select: (s: DragState) => T): T => useShown('drag', select);
/** The same, for the few parts that show where the board is or its zoom. */
export const useViewState = <T>(select: (s: AppState) => T): T => useShown('view', select);

/**
 * The store that changes card `cardId`: the app's own for a card on the open board (or none), the
 * Checklist panel's for its checklist. Everything that acts on a checklist item by its card goes
 * through here, so a key, a drag or a button in the panel never changes the open board instead.
 */
export function storeOfCard(cardId: string | null | undefined) {
  const s = appStore.getState();
  if (!cardId || s.board.cards[cardId]) return appStore;
  const id = appStore.checklistBoard();
  return id && s.boards.others[id]?.cards[cardId] ? appStore.storeFor(id) : appStore;
}

/** Whether the open board is read-only (view/comment share or signed-out public page): nothing on it can be changed. */
export const useViewOnly = () => useAppState((s) => s.ui.publicView || viewOnly(s.ui.shares, s.boards.open));

/** The store for the board this part of the screen shows (BoardScope): the Checklist panel's, or the app's own. */
export function useBoardStore() {
  const scope = use(BoardScope);
  return scope ? appStore.storeFor(scope) : appStore;
}
