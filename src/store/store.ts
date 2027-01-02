import type { StorageLike } from '../model/persist';
import { HOTKEYS_KEY } from '../model/hotkeys';
import { COLOR_THEME_KEY, startingColorTheme } from '../model/theme';
import { aiTidyActions } from './actions/aiTidy';
import { blockActions, type Copied } from './actions/blocks';
import { boardActions } from './actions/boards';
import { checklistActions } from './actions/checklist';
import { checklistPanelActions } from './actions/checklistPanel';
import { itemToolActions } from './actions/itemTools';
import { completedPanelActions } from './actions/completedPanel';
import { formatActions } from './actions/format';
import { gestureActions } from './actions/gestures';
import { habitColorActions } from './actions/habitColor';
import { habitActions } from './actions/habits';
import { journalActions } from './actions/journal';
import { moveActions } from './actions/moveToBoard';
import { planActions } from './actions/plan';
import { templateActions } from './actions/templates';
import { duplicateActions } from './actions/duplicate';
import { weightActions } from './actions/weight';
import { announce, announcer } from './announce';
import { createCore } from './core';
import { later, type Schedule } from './env';

// The single store: one state object (board data, view, ui), changed only through its actions.
// The core (core.ts) holds the state, saving and undo; the actions live in ./actions/ by topic.

export type * from './types';
export { BOARD_SAVE_DELAY, VIEW_SAVE_DELAY } from './core';

export type Store = ReturnType<typeof createStore>;

function saved(storage: StorageLike | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null; // Storage blocked: the default (Honey).
  }
}

export function createStore(storage: (StorageLike & { removeItem?(key: string): void }) | null, schedule: Schedule = later) {
  const { ctx, api } = createCore(storage, schedule);
  // The color theme is a per-device setting like light / dark, started from what this device saved.
  ctx.updateView((v) => ({ ...v, colorTheme: startingColorTheme(saved(storage, COLOR_THEME_KEY)) }));
  // Drop any leftover custom hotkeys saved before job 375 removed the feature.
  try {
    storage?.removeItem?.(HOTKEYS_KEY);
  } catch {
    // Storage blocked: ignore.
  }
  const boards = boardActions(ctx);
  const moves = moveActions(ctx, boards.hiddenBoards);
  const journal = journalActions(ctx);
  const habits = habitActions(ctx);
  const checklistPanel = checklistPanelActions(ctx);
  /** Undo or redo, told to screen readers when it changed the board. */
  const step = (which: 'undo' | 'redo') => () => {
    const [before, said] = [ctx.state.board, announcer.get()];
    api[which]();
    // Not over something the step had to say itself (a move undone with no room to take its cards back).
    if (ctx.state.board !== before && announcer.get() === said) announce(which === 'undo' ? 'Undid the last change' : 'Redid the last change');
  };
  const copied: Copied = { blocks: null, items: null };
  const base = {
    ...api,
    undo: step('undo'),
    redo: step('redo'),
    /** The Undo message's button: the same undo as Ctrl+Z, on the board the delete was on. */
    undoDelete() {
      const t = api.undoToast();
      if (!t) return;
      const [before, said] = [api.edits(), announcer.get()];
      ctx.undoOn(t.board, 'undo');
      ctx.updateUi({ undoToast: null });
      if (api.edits() !== before && announcer.get() === said) announce('Undid the last change');
    },
    dismissUndoToast: () => ctx.updateUi({ undoToast: null }),
    /** The checklist item or new block that was asked to take the cursor has taken it. */
    focusTaken: (id: string) => {
      const { focusItem, focusBlock } = ctx.state.ui;
      if (focusItem === id) ctx.updateUi({ focusItem: null, focusOffset: null });
      if (focusBlock === id) ctx.updateUi({ focusBlock: null });
    },
    ...blockActions(ctx, copied),
    ...boards,
    ...journal,
    ...habits,
    ...checklistPanel,
    ...weightActions(ctx, habits.habitsBoard),
    ...habitColorActions(ctx, habits.habitsBoard),
    ...moves,
    ...gestureActions(ctx, moves),
    ...templateActions(ctx),
    ...duplicateActions(ctx),
    ...planActions(ctx),
    ...aiTidyActions(ctx),
    ...checklistActions(ctx, copied),
    ...itemToolActions(ctx),
    ...formatActions(ctx),
  };
  type Scoped = typeof base;
  const scopedStores = new Map<string, Scoped>();
  /**
   * The store as board `id` sees it, for the Checklist panel (owner request, 2026-11-12): the same
   * actions, working on that board without opening it, each change an undo step on its own history.
   * Anything it doesn't redo (boards, the view) is the app's own. The same object each time.
   */
  function storeFor(id: string): Scoped {
    if (id === ctx.state.boards.open) return base;
    const had = scopedStores.get(id);
    if (had) return had;
    const s = ctx.scoped(id);
    const made: Scoped = {
      ...base,
      getState: () => s.state,
      undo: () => ctx.undoOn(id, 'undo'),
      redo: () => ctx.undoOn(id, 'redo'),
      ...blockActions(s, copied),
      ...gestureActions(s),
      ...checklistActions(s, copied),
      ...itemToolActions(s),
      ...formatActions(s),
      // The panel's one list is never deleted from it, whatever is selected (block keys stay on the open board).
      deleteSelection: () => false,
      deleteCard: () => {},
    };
    scopedStores.set(id, made);
    return made;
  }
  return {
    ...base,
    storeFor,
    ...completedPanelActions(ctx, {
      checklist: checklistPanel.completedChecklist,
      restoreOn: (id, itemId) => storeFor(id).restoreCompleted(itemId),
      undo: base.undo,
      redo: base.redo,
    }),
  };
}
