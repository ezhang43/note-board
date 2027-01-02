import * as B from '../../model/board';
import { announce, count } from '../announce';
import { createCard, createColumn } from '../../model/cards';
import { copyBlocks, pasteBlocks, type ClipEntry } from '../../model/clipboard';
import { cleanUp, completedCardOf, dayKey, restoreEntry } from '../../model/completed';
import { CARD_W, COLUMN_W, GRID, NEW_BLOCK_H, NEW_CARD_W, NEW_COLUMN_H, NEW_COLUMN_W, NEW_LIST_H } from '../../model/constants';
import { blockRect, blocksTouching, settle, snapAll, spotForNewBlock, topLevelRects } from '../../model/layout';
import { readImport } from '../../model/importFile';
import { EVENING_TITLE, LATER_TITLE, checklistCardOf, eveningCardOf, findChecklistBoard, laterCardOf } from '../../model/mainChecklist';
import { lineUp } from '../../model/lineUp';
import { allLocked, setLocked } from '../../model/lock';
import { webAddress } from '../../model/media';
import type { SharedCard } from '../../model/launch';
import { addImported, estimateHeight, packInLanes } from '../../model/milanote';
import type { ColorKey } from '../../model/palette';
import { returnPushes } from '../../model/placement';
import { boardRights, restorable, VIEW_ONLY_NOTE } from '../../model/sharing';
import { CHECKLIST_FONT_KEY, FONT_KEY, nextFontSize, phoneReadableZoom } from '../../model/font';
import { COLOR_THEME_KEY, THEME_KEY, type ColorTheme } from '../../model/theme';
import type { Board, Card, CardKind, Point, TodoItem, View } from '../../model/types';
import type { DimFilter } from '../../model/dim';
import type { VersionMeta } from '../../model/versions';
import type { Match } from '../../model/search';
import { pinchView } from '../../model/pinch';
import { centreOf, panBy, phoneCardWidth, resetZoom, screenToBoard, viewFillingWidth, viewFitting, viewShowing, zoomBy } from '../../model/view';
import { ARCHIVE_ID, readWorkspace, type Workspace } from '../../model/workspace';
import type { StoreContext } from '../core';
import type { SidePanelKind, Ui } from '../types';

// Board, view, selection and block actions: adding, importing, editing, collapsing, deleting,
// copying and moving cards and columns.

/** After expanding a block, blocks it pushes aside within this long (ms) are remembered, to go back when it collapses. */
const EXPAND_WATCH_MS = 1500;
/** Start remembering what opening collapsed block `id` pushes aside (call just before the commit that opens it). */
function watchExpanding(ctx: StoreContext, id: string) {
  ctx.layout.pushedBy.delete(id);
  ctx.layout.expanding = { id, until: Date.now() + EXPAND_WATCH_MS };
}
/** Imported cards start this far (screen pixels) below the top of the board area. */
const IMPORT_TOP_MARGIN = 40;

/**
 * Adds a new card and selects it with the cursor in its first field (a new to-do list: its title). A loose card can be given a width.
 * With `open`, the collapsed container it goes into is opened in the same step so the new card shows.
 */
export function addNewCard(ctx: StoreContext, kind: CardKind, place: B.Placement, w: number | null = null, open = false) {
  const card = { ...createCard(kind), w: w ?? NEW_CARD_W, h: kind === 'todo' ? NEW_LIST_H : null };
  ctx.commit((b) => B.addCard(open && place.type === 'column' ? B.toggleCollapsed(b, place.columnId) : b, card, place), { ui: { selection: [card.id], itemSel: null, focusBlock: card.id } });
  ctx.requestSettle([place.type === 'column' ? place.columnId : card.id]);
}

/** Adds a new column at a spot and selects it, with the cursor in its (empty) title. */
export function addNewColumn(ctx: StoreContext, at: Point, w = NEW_COLUMN_W) {
  const col = { ...createColumn(), w, h: NEW_COLUMN_H, ...at };
  ctx.commit((b) => B.addColumn(b, col), { ui: { selection: [col.id], itemSel: null, focusBlock: col.id } });
  ctx.requestSettle([col.id]);
}

/**
 * Adds several new loose cards in one undo step: packed in lanes at the top middle of the screen (or the
 * nearest free space, then the view is moved to them), selected, and laid out again with their real heights
 * once drawn. Used by Import file and the Brain dump. The caller has checked that the board may be changed.
 */
/**
 * Adds several new loose cards in one undo step: packed in lanes at the top middle of the screen (or near
 * `anchor`, replacing `replaceId` when splitting a note), selected, and laid out again with their real heights
 * once drawn. Used by Import file, Brain dump, and multi-line split paste.
 */
export function addCardsInLanes(ctx: StoreContext, cards: Card[], replaceId?: string): boolean {
  if (!replaceId) ctx.updateUi({ preview: null }); // an old version being looked at is put away first
  const ids = cards.map((c) => c.id);
  const guess = new Map(cards.map((c) => [c.id, estimateHeight(c)]));
  const size = packInLanes(ids, (id) => guess.get(id)!, { x: 0, y: 0 });
  const old = replaceId ? ctx.state.board.cards[replaceId] : undefined;
  const centre = ctx.screenCentre();
  const top = screenToBoard(ctx.state.view, { x: 0, y: IMPORT_TOP_MARGIN }).y;
  const base = replaceId ? B.deleteCard(ctx.state.board, replaceId) : ctx.state.board;
  const wantCentre = old ? { x: old.x + size.w / 2, y: old.y + size.h / 2 } : { x: centre.x, y: top + size.h / 2 };
  const origin = spotForNewBlock(base, size.w, size.h, wantCentre, ctx.measured);
  const { spots } = packInLanes(ids, (id) => guess.get(id)!, origin);
  if (!ctx.commit((b) => addImported(replaceId ? B.deleteCard(b, replaceId) : b, cards, spots), { ui: { selection: ids, itemSel: null, colourMenuOpen: false, confirm: null } })) return false;
  ctx.layout.importLayout = { ids, origin };
  if (!old) {
    const want = { x: centre.x - size.w / 2, y: top };
    const z = ctx.state.view.zoom;
    if (Math.abs(want.x - origin.x) > GRID || Math.abs(want.y - origin.y) > GRID)
      ctx.updateView((v) => panBy(v, Math.round((want.x - origin.x) * z), Math.round((want.y - origin.y) * z)));
  }
  return true;
}

/** "2 cards", "1 container and 3 cards": blocks `ids`, counting the cards inside the containers (one also selected only once). */
export function blocksText(board: Board, ids: string[]): string {
  const cols = ids.filter((id) => board.columns[id]);
  const cards = ids.length - cols.length + cols.reduce((n, id) => n + B.shownCardIds(board, id).filter((c) => !ids.includes(c)).length, 0);
  return [cols.length && count(cols.length, 'container'), cards && count(cards, 'card')].filter(Boolean).join(' and ');
}

/** What was copied in the app, in memory only: blocks (and how many times they have been pasted) and checklist items. */
export interface Copied {
  blocks: { entries: ClipEntry[]; pastes: number } | null;
  items: TodoItem[] | null;
}

export function blockActions(ctx: StoreContext, copied: Copied = { blocks: null, items: null }) {
  const { commit, updateUi, updateView, requestSettle, measured, liveSelection, layout } = ctx;
  // Phone: a new card fills the screen at the zoom it will be typed at. Typing zooms a zoomed-out board in to
  // readable text, so the width of the whole zoomed-out screen would run off it.
  const newPhoneWidth = (v: View) => phoneCardWidth(ctx.viewportSize().width, Math.max(v.zoom, phoneReadableZoom(v.fontSize)));
  /** Selection when the selection box started (kept when Ctrl is held). */
  let marqueeBase: string[] = [];

  /** Boards besides the app's own list of archived ones, which can be left over with nothing on it. */
  const real = (boards: Record<string, unknown>) => Object.keys(boards).filter((id) => id !== ARCHIVE_ID).length;
  const hasSeveralBoards = () => real(ctx.state.boards.others) > (ctx.state.boards.open === ARCHIVE_ID ? 1 : 0);
  /** A backup of several boards, or any backup while there are several boards here. */
  const replacesEveryBoard = (ws: Workspace) => real(ws.boards) > 1 || hasSeveralBoards();

  /** Put newly pasted / duplicated blocks on the board and select them. False where the board can't be changed (an old version, a read-only board). */
  function placeCopies(entries: ClipEntry[], times: number): boolean {
    let ids: string[] = [];
    const board = commit((b) => {
      const pasted = pasteBlocks(b, entries, times);
      ids = pasted.ids;
      return { board: pasted.board, ui: { selection: ids, confirm: null } };
    });
    if (!board) return false;
    // Pasted blocks keep their spot; whatever they would cover moves out of the way.
    requestSettle(ids.map((id) => B.topLevelOf(board, id)), true);
    return true;
  }

  /**
   * Clean up every list, or only list `onlyCardId`. The first Clean up makes the board's Completed
   * record, shown in the Completed panel and not drawn on the board (so where it is kept doesn't
   * matter). The toolbar's clears the selection; a list's own keeps the list selected. One undo
   * step. Returns how many items moved.
   */
  function cleanUpLists(now: Date, onlyCardId?: string): number {
    let moved = 0;
    const done = commit((b) => {
      const result = cleanUp(b, dayKey(now), { type: 'loose', x: 0, y: 0 }, undefined, onlyCardId);
      if (!result.count) return null;
      moved = result.count;
      return { board: result.board, ui: { selection: onlyCardId ? [onlyCardId] : [], itemSel: null, confirm: null } };
    });
    if (!done) return 0; // refused (an old version, a read-only board)
    if (moved) announce(`${count(moved, 'item')} moved to the Completed panel`);
    return moved;
  }

  /** Deletes `ids` as one undo step, then says "Deleted 2 cards" / "Deleted 1 container and 3 cards", with Undo. */
  function deleteBlocks(ids: string[], ui: Partial<Ui> = {}) {
    const text = `Deleted ${blocksText(ctx.state.board, ids)}`;
    ctx.deleting(text, () =>
      commit((b) => {
        const next = B.deleteBlocks(b, ids);
        return { board: next, ui: { ...ui, selection: liveSelection(next) } };
      }),
    );
  }

  /** A container with cards in it (the hidden Completed record doesn't count): deleting it asks first. */
  const hasCards = (b: Board, id: string) => B.shownCardIds(b, id).length > 0;
  const selPlace = (kind: CardKind, at?: Point, w: number | null = null, colId?: string): B.Placement => {
    const { board, ui } = ctx.state;
    const col = colId ? board.columns[colId] : undefined;
    const into = col ? { type: 'column' as const, columnId: col.id, index: col.cardIds.length } : at ? null : B.placementForNewCard(board, ui.selection.length === 1 ? ui.selection[0] : null);
    return into ?? { type: 'loose', ...spotForNewBlock(board, w ?? CARD_W, NEW_BLOCK_H[kind], at ?? ctx.screenCentre(), measured) };
  };
  const dropCard = (card: Card, place: B.Placement) => {
    if (!commit((b) => B.addCard(b, card, place), { ui: { selection: [card.id], itemSel: null, colourMenuOpen: false, confirm: null } })) return null;
    requestSettle([place.type === 'column' ? place.columnId : card.id]);
    return card.id;
  };

  return {
    // ---------- board ----------
    renameBoard(name: string) {
      const { ui, boards } = ctx.state;
      if (boardRights(ui.shares, boards.open, boards.home).rename) commit((b) => B.renameBoard(b, name), { merge: 'board-name' });
    },
    /** Whether there is another board besides the open one. */
    hasSeveralBoards,
    /**
     * Turning snapping back on moves every block (position and resized sizes) onto the grid. Whatever
     * that makes overlap moves to the nearest free spot (not straight down), in the same undo step.
     */
    toggleSnap() {
      const on = !ctx.state.board.snap;
      commit((b) => (on ? settle(snapAll(B.setSnap(b, true)), measured) : B.setSnap(b, false)));
    },

    // ---------- view ----------
    /** Light / dark toggle: switches the look and remembers the choice on this device. */
    toggleTheme() {
      const theme = ctx.state.view.theme === 'dark' ? 'light' : 'dark';
      updateView((v) => ({ ...v, theme }));
      ctx.write(THEME_KEY, theme);
    },
    /** Appearance menu: picks a color theme (accent and board tint) and remembers it on this device. */
    setColorTheme(colorTheme: ColorTheme) {
      updateView((v) => (v.colorTheme === colorTheme ? v : { ...v, colorTheme }));
      ctx.write(COLOR_THEME_KEY, colorTheme);
    },
    /** A+ / A−: text on cards and columns one size bigger or smaller, remembered on this device. */
    changeFontSize(step: 1 | -1) {
      const fontSize = nextFontSize(ctx.state.view.fontSize, step);
      updateView((v) => (v.fontSize === fontSize ? v : { ...v, fontSize }));
      ctx.write(FONT_KEY, fontSize);
    },
    /** Ctrl + / Ctrl − in the Checklist panel: its own text one size bigger or smaller, remembered on this device. */
    changeChecklistFontSize(step: 1 | -1) {
      const checklistFontSize = nextFontSize(ctx.state.view.checklistFontSize, step);
      updateView((v) => (v.checklistFontSize === checklistFontSize ? v : { ...v, checklistFontSize }));
      ctx.write(CHECKLIST_FONT_KEY, checklistFontSize);
    },
    /** Ctrl+0 in the Checklist panel: its text back to Normal. */
    resetChecklistFontSize() {
      updateView((v) => (v.checklistFontSize === 'normal' ? v : { ...v, checklistFontSize: 'normal' }));
      ctx.write(CHECKLIST_FONT_KEY, 'normal');
    },
    panBy: (dx: number, dy: number) => updateView((v) => panBy(v, dx, dy)),
    zoomAt: (at: Point, factor: number) => updateView((v) => zoomBy(v, at, factor)),
    /** Two-finger pinch: the view for fingers now at `to`, from the view and fingers when it began. */
    pinchTo: (start: View, from: [Point, Point], to: [Point, Point]) =>
      updateView((v) => {
        const p = pinchView(start, from, to);
        return { ...v, zoom: p.zoom, panX: p.panX, panY: p.panY };
      }),
    zoomAtCentre: (factor: number) => updateView((v) => zoomBy(v, centreOf(ctx.viewportSize()), factor)),
    resetZoom: () => updateView((v) => resetZoom(v, ctx.viewportSize())),
    // ---------- search (owner request) ----------
    // A bar that opens afresh always starts on This board (owner request, 2026-10-19).
    openFind: () => {
      const find = ctx.state.ui.find;
      updateUi({ find: { query: find?.query ?? '', current: null, all: find?.all ?? false, from: find?.from ?? ctx.state.boards.open, dim: find?.dim }, colourMenuOpen: false });
    },
    closeFind: () => updateUi({ find: null }),
    setFindQuery: (query: string) => updateUi({ find: { all: false, ...ctx.state.ui.find, query, current: null, from: ctx.state.boards.open } }),
    /** This board / All boards: the matches start again from the open board. */
    setFindAll: (all: boolean) => updateUi({ find: { query: '', ...ctx.state.ui.find, all, current: null, from: ctx.state.boards.open } }),
    /** Which cards stay bright while Search is open; the rest are dimmed (owner request 2027-01-02). */
    setDim: (dim: DimFilter) => {
      const find = ctx.state.ui.find;
      if (find) updateUi({ find: { ...find, dim } });
    },
    /** The match to show and mark as the current one. */
    showMatch: (current: Match | null) => {
      const find = ctx.state.ui.find;
      if (find) updateUi({ find: { ...find, current } });
    },

    // ---------- version history (owner request) ----------
    toggleHistory: () => updateUi({ historyOpen: !ctx.state.ui.historyOpen, sidePanel: null, completedSteps: null, preview: null, selection: [], itemSel: null, colourMenuOpen: false }),
    /** Opens or closes the side panel (owner request: focus timer); it takes the place of Version history. A Completed panel opened again starts its unticks afresh. */
    toggleSidePanel: (panel: SidePanelKind) =>
      updateUi(ctx.state.ui.sidePanel === panel ? { sidePanel: null, completedSteps: null } : { sidePanel: panel, historyOpen: false, preview: null, completedSteps: null }),
    /** Closes `panel` if it is the side panel open (the calendar on a sign-out); any other stays. */
    closeSidePanel: (panel: SidePanelKind) => {
      if (ctx.state.ui.sidePanel === panel) updateUi({ sidePanel: null, completedSteps: null });
    },
    /** The Completed panel's × and Escape. */
    closeCompleted: () => {
      if (ctx.state.ui.sidePanel === 'completed') updateUi({ sidePanel: null, completedSteps: null });
    },
    /** Show an old version on the board, read-only (the real board is untouched); a drag, resize or box-select in progress ends. */
    previewVersion(meta: VersionMeta, board: Board) {
      updateUi({ preview: { meta, board }, selection: [], itemSel: null, confirm: null, tidyNote: null, deleteCompleted: null, drag: null, resize: null, itemDrag: null, newDrag: null, marquee: null });
    },
    endPreview: () => updateUi({ preview: null }),
    /** Whether `text` is a BusyAnts backup (one board, or every board, that this version can read). */
    isBackup: (text: string) => readWorkspace(text) !== null,
    /**
     * Whether restoring `text` replaces every board: a backup of several boards, or any backup
     * while there are several boards here. Otherwise it only replaces the open board.
     */
    isFullBackup(text: string) {
      const got = readWorkspace(text);
      return !!got && !got.legacy && replacesEveryBoard(got.ws);
    },
    /**
     * Put a backup file in place (owner request). One board's backup (with one board here) replaces
     * the open board: one change, so Ctrl+Z brings it back. Otherwise every board is replaced (undo
     * starts over; the boards before are kept in Version history). Boards of a share someone else
     * shared with this person stay as they are (owner, 2026-10-06; see restorable). Returns those
     * shares' starting boards, false (changing nothing) if `text` isn't a backup, or 'loading'
     * (changing nothing) while it isn't yet known which boards are shared (job #33).
     */
    restoreBackup(text: string): string[] | false | 'loading' {
      const got = readWorkspace(text);
      if (!got) return false;
      if (!ctx.state.ui.sharesKnown) return 'loading';
      updateUi({ preview: null }); // an old version being looked at is put away first
      if (!got.legacy && replacesEveryBoard(got.ws)) {
        const now = ctx.workspace();
        const all = [...new Set([...Object.keys(got.ws.boards), ...Object.keys(now.boards)])];
        const result = restorable(ctx.state.ui.shares, all);
        const ok = new Set(result.ids);
        const boards = Object.fromEntries(all.map((id) => [id, ok.has(id) ? got.ws.boards[id] : now.boards[id]]).filter(([, b]) => b));
        // A backup can't make a board shared with this person their home board: their home stays.
        const home = ok.has(got.ws.home) ? got.ws.home : now.home;
        boards[home] ??= now.boards[home];
        // Restoring a backup keeps current Trash, dropping only entries whose board id is now live.
        const keptTrash = now.trash
          ? Object.fromEntries(Object.entries(now.trash).filter(([id]) => id !== home && !boards[id]))
          : undefined;
        const trash = keptTrash && Object.keys(keptTrash).length ? keptTrash : undefined;
        ctx.replaceWorkspace(trash ? { home, boards, trash } : { home, boards }, true);
        updateUi({ historyOpen: false });
        return result.kept;
      }
      const { kept } = restorable(ctx.state.ui.shares, [ctx.state.boards.open]);
      if (!kept.length) {
        const board = got.ws.boards[got.ws.home]; // not just the first: a left-over list of archived boards may sort before it
        commit(() => board, { ui: { selection: [], itemSel: null, confirm: null, historyOpen: false } });
      }
      return kept;
    },
    /** Opening the board (owner request): bring every card and column into view, centred. */
    showWholeBoard: () => updateView((v) => viewShowing(topLevelRects(ctx.state.board, ctx.measured), ctx.viewportSize(), v)),
    /** Fit to screen (owner request): every card and column in view, as large as fits (up to 100%). */
    fitToScreen: () => updateView((v) => viewFitting(topLevelRects(ctx.state.board, ctx.measured), ctx.viewportSize(), v)),

    // ---------- selection and menus ----------
    /** Select just this block. (Selected checklist items stay selected if they are in it.) */
    select: (id: string) => {
      const { selection: sel, itemSel } = ctx.state.ui;
      updateUi({ selection: sel.length === 1 && sel[0] === id ? sel : [id], itemSel: itemSel?.cardId === id ? itemSel : null });
    },
    /**
     * Pressing a block: with Ctrl / Shift it is added to or removed from the selection;
     * otherwise it becomes the selection, unless it is already part of a bigger selection
     * (so dragging it moves the whole selection).
     */
    pressBlock(id: string, additive: boolean) {
      const sel = ctx.state.ui.selection;
      if (additive) updateUi({ selection: sel.includes(id) ? sel.filter((s) => s !== id) : [...sel, id], itemSel: null });
      else if (!sel.includes(id)) updateUi({ selection: [id], itemSel: null });
      else updateUi({ itemSel: null });
    },
    /** Ctrl+A: every column and loose card (not the Completed record, which isn't drawn on the board). */
    selectAll: () => updateUi({ selection: ctx.state.board.order.filter((id) => ctx.state.board.cards[id]?.kind !== 'completed'), itemSel: null }),
    /** Click on empty board or Escape: clear the selection and close menus. */
    clearSelection: () => updateUi({ selection: [], itemSel: null, colourMenuOpen: false, confirm: null, deleteCompleted: null }),
    toggleColourMenu() {
      updateUi({ colourMenuOpen: !ctx.state.ui.colourMenuOpen });
    },
    /** The keyboard shortcuts panel. */
    toggleShortcuts: () => updateUi({ shortcutsOpen: !ctx.state.ui.shortcutsOpen }),
    closeShortcuts: () => updateUi({ shortcutsOpen: false }),
    /** Auto-colour: give every column its own colour. */
    autoColour: () => commit((b) => B.autoColour(b)),
    recolourSelection: (color: ColorKey | null) => commit((b) => B.recolour(b, ctx.state.ui.selection, color)),

    // ---------- selection box ----------
    /** Start a selection box. With `keep` (Ctrl held) the current selection is added to. */
    startMarquee(at: Point, keep: boolean) {
      marqueeBase = keep ? ctx.state.ui.selection : [];
      updateUi({ marquee: { x: at.x, y: at.y, w: 0, h: 0 }, selection: marqueeBase, itemSel: null, colourMenuOpen: false, confirm: null });
    },
    /** The box now runs from `from` to `to` (canvas pixels): select everything it touches, live. */
    updateMarquee(from: Point, to: Point) {
      const { view, board } = ctx.state;
      const box = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
      const a = screenToBoard(view, { x: box.x, y: box.y });
      const z = view.zoom;
      const hits = blocksTouching(board, { ...a, w: box.w / z, h: box.h / z }, measured);
      updateUi({ marquee: box, selection: [...marqueeBase, ...hits.filter((id) => !marqueeBase.includes(id))] });
    },
    endMarquee: () => updateUi({ marquee: null }),

    // ---------- adding ----------
    addCard(kind: CardKind, phone = false) {
      const { board, ui, view } = ctx.state;
      const into = B.placementForNewCard(board, ui.selection.length === 1 ? ui.selection[0] : null);
      const w = phone && !into ? newPhoneWidth(view) : null;
      addNewCard(ctx, kind, into ?? { type: 'loose', ...spotForNewBlock(board, w ?? NEW_CARD_W, NEW_BLOCK_H[kind], ctx.screenCentre(), measured) }, w);
    },
    /** How tall a block is drawn, if it has been measured. */
    measuredHeight: measured,
    addNoteAt(at: Point) {
      if (!ctx.viewOnly()) addNewCard(ctx, 'note', selPlace('note', at, NEW_CARD_W));
    },
    /** A double tap on the empty board (touch screens): a new checklist there. On a phone it fills the screen's width, like + does. */
    addListAt(at: Point, phone = false) {
      if (ctx.viewOnly()) return;
      const w = phone ? newPhoneWidth(ctx.state.view) : null;
      addNewCard(ctx, 'todo', selPlace('todo', at, w ?? NEW_CARD_W), w);
    },
    addPastedNote(raw: string): string | null {
      const text = raw.replace(/\r\n?/g, '\n').trim();
      if (ctx.viewOnly() || !text || /^(?:javascript|data|vbscript|file|blob):\S/i.test(text)) return null;
      const card = { ...createCard('note'), text };
      return dropCard(card, selPlace('note'));
    },
    splitNoteIntoCards(cardId: string, lines: string[]): boolean {
      const existing = ctx.state.board.cards[cardId];
      if (ctx.viewOnly() || lines.length < 2 || existing?.kind !== 'note') return false;
      const cards = lines.map((text) => ({ ...createCard('note'), text }));
      const col = B.columnOf(ctx.state.board, cardId);
      if (col) {
        const at = col.cardIds.indexOf(cardId);
        if (!commit((b) => cards.reduce((n, c, i) => B.addCard(n, c, { type: 'column', columnId: col.id, index: at + i }), B.deleteCard(b, cardId)), { ui: { selection: cards.map((c) => c.id), itemSel: null, colourMenuOpen: false, confirm: null } })) return false;
        requestSettle([col.id]);
      } else if (!addCardsInLanes(ctx, cards, cardId)) {
        return false;
      }
      announce(`Split into ${count(cards.length, 'card')}`);
      return true;
    },
    addCardToColumn(columnId: string, kind: CardKind) {
      const col = ctx.state.board.columns[columnId];
      if (!col) return;
      if (col.collapsed) watchExpanding(ctx, columnId);
      addNewCard(ctx, kind, { type: 'column', columnId, index: 0 }, null, col.collapsed);
    },
    addLinkCard(url: string, at?: Point, columnId?: string): boolean {
      const address = webAddress(url);
      if (!address) return false;
      const card = { ...createCard('link'), url: address };
      dropCard(card, selPlace('link', at, null, columnId));
      return true;
    },
    /** Something shared from another app (model/launch.ts): placed as a pasted card is. False where the board can't be changed. */
    addShared(shared: SharedCard): boolean {
      const kind = 'url' in shared ? 'link' : 'note';
      return dropCard({ ...createCard(kind), ...shared }, selPlace(kind)) !== null;
    },
    /** Phone (owner request): starting to edit in block `id` (a card in a container: the container) fills the screen's width with it, and the top of the tapped block (`top.from`, in canvas pixels) goes to `top.to`. */
    fitBlockWidth(id: string, top: { from: number; to: number }) {
      const rect = blockRect(ctx.state.board, B.topLevelOf(ctx.state.board, id), measured);
      if (rect) updateView((v) => viewFillingWidth(v, ctx.viewportSize(), rect, top, phoneReadableZoom(v.fontSize)));
    },
    /** Clicking New column. On a phone it stays narrower: a phone fills its screen with the container, so a narrower one shows bigger. */
    addColumn(phone = false) {
      const w = phone ? COLUMN_W : NEW_COLUMN_W;
      addNewColumn(ctx, spotForNewBlock(ctx.state.board, w, NEW_BLOCK_H.column, ctx.screenCentre(), measured), w);
    },

    /**
     * File → Import file…: a Markdown (Milanote, Obsidian…), text, HTML, JSON or PDF file's cards
     * (a PDF comes as its pages of text) are added loose to this board, in lanes, at the top middle
     * of the screen (or the nearest free space), and selected. One undo removes them all. Returns
     * how many cards were added, and a note to show when the file couldn't be read or was cut short.
     */
    importFile(text: Parameters<typeof readImport>[1], name = 'board.md'): { added: number; note: string } {
      // The browser's parser only builds a tree: no scripts run and nothing is loaded.
      if (ctx.viewOnly()) return { added: 0, note: VIEW_ONLY_NOTE };
      const { cards, note } = readImport(name, text, (html) => new DOMParser().parseFromString(html, 'text/html'));
      if (!cards.length) return { added: 0, note };
      addCardsInLanes(ctx, cards);
      return { added: cards.length, note };
    },

    /** Clean up (toolbar): every ticked checklist item moves into the board's Completed card, under today's date. */
    cleanUp(now: Date = new Date()): number {
      return cleanUpLists(now);
    },

    /**
     * Clean up one list (the Clean up button in its title row, job 200): only its ticked items move into the
     * Completed card. The list stays selected. One undo step. Returns how many items moved.
     */
    cleanUpList(cardId: string, now: Date = new Date()): number {
      return cleanUpLists(now, cardId);
    },

    /** Unticking an item in the Completed panel sends it back to its list (or a new list, if that's gone). */
    restoreCompleted(itemId: string) {
      let cardId: string | null = null;
      const board = commit((b) => {
        if (!completedCardOf(b)) return null;
        // If its list is gone, the new list goes at the free spot nearest the middle of the screen.
        const place = { type: 'loose', ...spotForNewBlock(b, CARD_W, NEW_BLOCK_H.todo, ctx.screenCentre(), measured) } as const;
        // On the Main checklist board, an item whose list is gone goes back into its section's list (job 274 check).
        const shared = ctx.state.ui.shares.flatMap((sh) => sh.boards);
        const onChecklist = ctx.state.boards.open === findChecklistBoard(ctx.workspace(), shared);
        const entry = onChecklist ? completedCardOf(b)?.groups.flatMap((g) => g.entries).find((e) => e.item.id === itemId) : undefined;
        const into = onChecklist
          ? entry?.fromTitle === EVENING_TITLE
            ? (eveningCardOf(b)?.id ?? checklistCardOf(b)?.id)
            : entry?.fromTitle === LATER_TITLE
              ? (laterCardOf(b)?.id ?? checklistCardOf(b)?.id)
              : checklistCardOf(b)?.id
          : undefined;
        const result = restoreEntry(b, itemId, place, undefined, into);
        cardId = result.cardId;
        return cardId ? result.board : null;
      });
      if (board && cardId && board.order.includes(cardId)) requestSettle([cardId]);
    },

    // ---------- editing ----------
    // Typing in a note on the board is plain text, so a Journal note edited there drops its formatting (undoable).
    setNoteText: (id: string, text: string) =>
      commit((b) => B.updateCard(b, id, (c) => (c.kind === 'note' && c.text !== text ? (({ rich: _r, ...rest }) => ({ ...rest, text }))(c) : c)), { merge: `text:${id}` }),
    setCardTitle: (id: string, title: string) =>
      commit((b) => B.updateCard(b, id, (c) => ((c.kind === 'todo' || c.kind === 'link') && c.title !== title ? { ...c, title } : c)), { merge: `title:${id}` }),
    setLinkUrl: (id: string, url: string) =>
      commit((b) => B.updateCard(b, id, (c) => (c.kind === 'link' && c.url !== url ? { ...c, url } : c)), { merge: `url:${id}` }),
    setItemText: (cardId: string, itemId: string, text: string) =>
      commit((b) => B.setItemText(b, cardId, itemId, text), { merge: `item:${itemId}` }),
    setColumnTitle: (id: string, title: string) => commit((b) => B.updateColumn(b, id, { title }), { merge: `coltitle:${id}` }),

    // ---------- collapsing ----------
    /** Collapse all / Expand all: if anything is open, collapse everything; otherwise open everything. One undo step. */
    /**
     * Collapse all / Expand all: on the selected blocks if any are selected, else on everything
     * (owner request). Collapsing closes the gaps below; expanding straight after gives back the
     * layout from before.
     */
    toggleAllCollapsed() {
      const board = ctx.state.board;
      const sel = liveSelection(board);
      const scope = sel.length ? sel : null;
      const collapse = B.anyExpanded(board, scope ?? undefined);
      layout.pushedBy.clear();
      layout.expanding = null;
      if (collapse) {
        const before = B.layoutSnapshot(board);
        ctx.startClosing(() => commit((b) => (scope ? B.setCollapsedFor(b, scope, true) : B.setAllCollapsed(b, true))));
        layout.collapseAll = { before, after: B.layoutSnapshot(ctx.state.board), scope };
        return;
      }
      // Expanding the same blocks right after collapsing them gives back the layout from before.
      const saved = layout.collapseAll;
      const same = saved && (saved.scope === scope || (!!saved.scope && !!scope && saved.scope.length === scope.length && saved.scope.every((id) => scope.includes(id))));
      layout.collapseAll = null;
      layout.expandAllUntil = Date.now() + EXPAND_WATCH_MS;
      commit((b) =>
        same ? B.restoreLayout(b, saved.before, saved.after, scope ?? undefined) : scope ? B.setCollapsedFor(b, scope, false) : B.setAllCollapsed(b, false),
      );
      requestSettle();
    },
    /**
     * Collapse arrow. Expanding starts remembering which blocks the growing block pushes aside;
     * collapsing puts them back (part of the same undo step).
     */
    toggleCollapsed(id: string) {
      const blk = B.blockOf(ctx.state.board, id);
      if (!blk) return;
      if (blk.collapsed) {
        watchExpanding(ctx, id);
        commit((b) => B.toggleCollapsed(b, id));
        return;
      }
      if (layout.expanding?.id === id) layout.expanding = null;
      const top = B.topLevelOf(ctx.state.board, id);
      const pushes = layout.pushedBy.get(id);
      layout.pushedBy.delete(id);
      // Whatever is below then moves straight up, so no empty space is left (owner request).
      ctx.startClosing(() =>
        commit((b) => (pushes ? returnPushes(B.toggleCollapsed(b, id), pushes, top, measured) : B.toggleCollapsed(b, id))),
      );
    },

    /** Same width: the selected loose cards and columns take the first one's width. One undo step. */
    matchWidths() {
      const ids = liveSelection(ctx.state.board).filter((id) => ctx.state.board.order.includes(id));
      if (ids.length < 2) return;
      commit((b) => B.matchWidths(b, ids));
      requestSettle(ids);
    },
    /** Lock or unlock (owner request 2027-01-02): locks every selected block, or unlocks them when all are locked. One undo step. */
    toggleLock() {
      const ids = liveSelection(ctx.state.board);
      if (ids.length) commit((b) => setLocked(b, ids, !allLocked(b, ids)));
    },
    /** A locked block's padlock. */
    unlock(id: string) {
      commit((b) => setLocked(b, [id], false));
    },
    /** Line up (owner request 2027-01-02): the selected loose cards and columns go into neat rows and columns; whatever they would cover moves. One undo step. */
    lineUpSelection() {
      const ids = liveSelection(ctx.state.board).filter((id) => ctx.state.board.order.includes(id));
      commit((b) => {
        const next = lineUp(b, ids, measured);
        return next === b ? b : settle(next, measured, ids);
      });
    },

    // ---------- deleting ----------
    deleteCard(id: string) {
      ctx.deleting('Deleted 1 card', () => commit((b) => B.deleteCard(b, id), { ui: { selection: liveSelection(ctx.state.board, [id]) } }));
    },
    /** A container's trash can: asks first when it has cards; an empty one goes at once, with Undo (owner, 2026-10-22). */
    askDeleteColumn(id: string) {
      if (ctx.viewOnly()) return; // nothing is deleted on a read-only board (job 161), so nothing is asked
      if (hasCards(ctx.state.board, id)) updateUi({ confirm: { columnId: id, ids: [id] } });
      else deleteBlocks([id], { confirm: null, colourMenuOpen: false });
    },
    cancelDelete: () => updateUi({ confirm: null }),
    confirmDelete() {
      const c = ctx.state.ui.confirm;
      if (c) deleteBlocks(c.ids, { confirm: null });
    },
    /**
     * Delete / Backspace: delete the selection. If it includes a container with cards, the same
     * confirmation as the container's trash can appears first. Returns false when nothing is selected.
     */
    deleteSelection(): boolean {
      const { board, ui } = ctx.state;
      // Not while a block is being dragged or resized: it would vanish from under the pointer.
      if (ui.drag || ui.resize) return true;
      const ids = liveSelection(board);
      if (!ids.length) return false;
      if (ctx.viewOnly()) return true; // nothing is deleted on a read-only board (job 161), so nothing is asked
      const firstColumn = ids.find((id) => hasCards(board, id));
      if (firstColumn) {
        updateUi({ confirm: { columnId: firstColumn, ids } });
        return true;
      }
      deleteBlocks(ids, { colourMenuOpen: false });
      return true;
    },

    // ---------- clipboard ----------
    copySelection(): boolean {
      const entries = copyBlocks(ctx.state.board, liveSelection(ctx.state.board));
      if (!entries.length) return false;
      copied.blocks = { entries, pastes: 0 };
      return true;
    },
    paste(): boolean {
      if (!copied.blocks) return false;
      copied.blocks.pastes += 1;
      return placeCopies(copied.blocks.entries, copied.blocks.pastes);
    },
    /** On sign-out, or when another person signs in: what the last person copied is theirs (Gemini review, 2026-12-29). */
    forgetCopied() {
      copied.blocks = null;
      copied.items = null;
    },
    /** Ctrl+D: copies of the selection, 40px down and right. Leaves the clipboard alone. */
    duplicate(): boolean {
      const entries = copyBlocks(ctx.state.board, liveSelection(ctx.state.board));
      if (!entries.length) return false;
      return placeCopies(entries, 1);
    },

    /**
     * Arrow keys: the selected loose blocks and columns move by `dx`, `dy` grid steps, keeping their
     * spot like a drag (whatever is in the way moves). A single selected card inside a column moves
     * up / down its column instead. Presses in quick succession are one undo step.
     */
    nudgeSelection(dx: number, dy: number): boolean {
      const b0 = ctx.state.board;
      const sel = liveSelection(b0);
      if (!sel.length) return false;
      if (sel.length === 1 && !b0.order.includes(sel[0])) {
        if (dy === 0) return true;
        const id = sel[0];
        commit((b) => B.shiftInColumn(b, id, dy < 0 ? -1 : 1), { merge: `nudge:${id}` });
        requestSettle([B.topLevelOf(ctx.state.board, id)]);
        return true;
      }
      const ids = sel.filter((id) => b0.order.includes(id));
      if (!ids.length) return true;
      commit((b) => settle(B.moveBlocksBy(b, ids, dx * GRID, dy * GRID), measured, ids), { merge: `nudge:${ids.join(',')}` });
      return true;
    },
  };
}
