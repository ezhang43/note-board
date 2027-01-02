import type { AppState } from './types';

// Who on the screen hears about a change (speed on a board of hundreds of cards). The two changes that
// come many times a second, the board moving or zooming and a block being dragged, concern only a few
// parts of the screen, but every card and checklist row used to look at the whole state again for each
// of them. So a part says which of the two it needs (useAppState, useDragState and useViewState in
// appStore.ts), and isn't told about the ones it doesn't. Only who is told changes here, never the state.

/** The state without where the board is and how far it is zoomed in. */
export type DragState = Omit<AppState, 'view'> & { view: Omit<AppState['view'], 'panX' | 'panY' | 'zoom'> };
/** The state without that, and without the block being dragged: all most of the screen needs. */
export type StillState = Omit<DragState, 'ui'> & { ui: Omit<AppState['ui'], 'drag'> };

/** What a part of the screen needs to hear about: everything, all but the board moving, or neither that nor a drag. */
export type Needs = 'view' | 'drag' | 'still';

const MOVING_VIEW = new Set<string>(['panX', 'panY', 'zoom']);
const DRAGGED = new Set<string>(['drag']);

/** Whether `a` and `b` have the same values, leaving out the keys in `but`. */
function same<T extends object>(a: T, b: T, but: Set<string>): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof T & string>;
  for (const k of keys) if (!but.has(k) && a[k] !== b[k]) return false;
  return true;
}

/** Who a change from `prev` to `next` concerns: 'still' is everyone. */
export function concerns(prev: AppState, next: AppState): Needs {
  if (prev.board !== next.board || prev.boards !== next.boards || !same(prev.view, next.view, MOVING_VIEW) || !same(prev.ui, next.ui, DRAGGED)) return 'still';
  return prev.ui.drag !== next.ui.drag ? 'drag' : 'view';
}

/** Listens to the store once, and passes each change on to the parts of the screen it concerns. */
export function watchScreen(store: { getState(): AppState; subscribe(listener: () => void): () => void }) {
  const listeners: Record<Needs, Set<() => void>> = { view: new Set(), drag: new Set(), still: new Set() };
  let seen = store.getState();
  store.subscribe(() => {
    const prev = seen;
    seen = store.getState(); // before anyone is told: one of them may change the state again
    if (seen === prev) return;
    const who = concerns(prev, seen);
    if (who === 'still') listeners.still.forEach((l) => l());
    if (who !== 'view') listeners.drag.forEach((l) => l());
    listeners.view.forEach((l) => l());
  });
  /** `subscribe` for a part with these needs: the same function each time, so React doesn't subscribe again on every draw. */
  const subscribe = (needs: Needs) => (listener: () => void) => {
    listeners[needs].add(listener);
    return () => void listeners[needs].delete(listener);
  };
  return { view: subscribe('view'), drag: subscribe('drag'), still: subscribe('still') };
}
