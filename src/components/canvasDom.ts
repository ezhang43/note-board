import { COLUMN_DROP_REACH } from '../model/constants';
import { columnAt, insertIndex } from '../model/geometry';
import { panToShow, screenToBoard, zoomForFind } from '../model/view';
import { appStore } from '../store/appStore';
import { wake } from './farAway';

// Reading positions from what is drawn on screen. Kept here so components stay simple.

let canvasEl: HTMLElement | null = null;

export function setCanvasElement(el: HTMLElement | null) {
  canvasEl = el;
}

/** Screen (client) coordinates → board coordinates. */
export function clientToBoard(clientX: number, clientY: number) {
  const r = canvasEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return screenToBoard(appStore.getState().view, { x: clientX - r.left, y: clientY - r.top });
}

/** Screen (client) coordinates → pixels from the canvas's top-left corner (of what the phone's list has scrolled past, too). */
export function clientToCanvas(clientX: number, clientY: number) {
  const r = canvasEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return { x: clientX - r.left, y: clientY - r.top + (canvasEl?.scrollTop ?? 0) };
}

/** How far the phone's list is scrolled (0 on the board). */
export const listScroll = () => canvasEl?.scrollTop ?? 0;

/** Whether the board is drawn as the phone's list now (useListView), for event handlers. */
export const isListed = () => !!canvasEl?.classList.contains('as-list');

/** How big the cards are drawn: the board's zoom, and always full size in the phone's list. */
export const drawnZoom = () => (isListed() ? 1 : appStore.getState().view.zoom);

/** Moves what is shown by this many screen pixels: the board, or the phone's list (up and down only), which scrolls. */
export function panBoard(dx: number, dy: number) {
  if (!isListed()) return appStore.panBy(dx, dy);
  // No further than the cards go: a lifted item's label at the bottom edge would make the page longer, and so on without end.
  const end = canvasEl!.querySelector<HTMLElement>('.world')!.offsetHeight - canvasEl!.clientHeight;
  canvasEl!.scrollTop = Math.min(canvasEl!.scrollTop - dy, Math.max(0, end));
}

/** Where the board area is on screen (null before it is drawn). */
export function canvasRect(): DOMRect | null {
  return canvasEl?.getBoundingClientRect() ?? null;
}

/** True if the point is over the board (not the toolbar or outside the window). */
export function isOverCanvas(clientX: number, clientY: number) {
  const r = canvasEl?.getBoundingClientRect();
  return !!r && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
}

/** Drawn sizes (board pixels) of every block except `block` and anything inside it. */
export function otherBlockSizes(block: HTMLElement) {
  if (!canvasEl) return [];
  return Array.from(canvasEl.querySelectorAll<HTMLElement>('[data-card-id], [data-col-id]'))
    // A card inside a far container isn't laid out (farAway.ts): reading it would lay it out; the container counts.
    .filter((el) => el !== block && !block.contains(el) && !el.parentElement?.closest('[data-far]'))
    .map((el) => ({ id: (el.dataset.cardId ?? el.dataset.colId)!, w: el.offsetWidth, h: el.offsetHeight }));
}

/**
 * The loose cards and containers, which sit straight on the board. Read off the board itself: searching
 * everything inside it is slow on a board of hundreds of cards, and a drag asks on every mouse move.
 */
function looseElements(): HTMLElement[] {
  return Array.from(canvasEl?.querySelector('.world')?.children ?? []) as HTMLElement[];
}

function columnElements(): HTMLElement[] {
  return looseElements().filter((el) => el.dataset.colId);
}

/** The column under the pointer, for dropping a card into. */
export function columnUnder(clientX: number, clientY: number): string | null {
  const cols = columnElements().map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.colId!, rect: { x: r.left, y: r.top, w: r.width, h: r.height } };
  });
  return columnAt({ x: clientX, y: clientY }, cols, COLUMN_DROP_REACH * appStore.getState().view.zoom);
}

/**
 * The loose card of `kind` under the pointer (a checklist: its title row or items; a board card: all of it), other than
 * the blocks being dragged. Tested where each card sits when not pushed aside by the drag, so it doesn't move away from under the pointer.
 */
function looseUnder(kind: 'todo' | 'board', clientX: number, clientY: number): string | null {
  if (!canvasEl) return null;
  const { board, view, ui } = appStore.getState();
  let found: string | null = null;
  for (const block of looseElements()) {
    const id = block.dataset.cardId;
    const card = id ? board.cards[id] : undefined;
    // A card far off the screen (farAway.ts) can't be under the pointer, and measuring inside it would lay it out.
    if (!id || card?.kind !== kind || id === ui.drag?.id || ui.drag?.group.includes(id) || block.hasAttribute('data-far')) continue;
    const pushed = ui.drag?.bumped[id];
    const dx = pushed ? (card.x - pushed.x) * view.zoom : 0;
    const dy = pushed ? (card.y - pushed.y) * view.zoom : 0;
    const under = (el: Element) => {
      const r = el.getBoundingClientRect();
      return clientX >= r.left + dx && clientX <= r.right + dx && clientY >= r.top + dy && clientY <= r.bottom + dy;
    };
    // simple: the last card found is taken as the one on top, and a note lying over it doesn't
    // hide it. Fine while cards rarely overlap (they are pushed apart); use elementsFromPoint if they do.
    if (under(block) && (kind === 'board' || Array.from(block.querySelectorAll('[data-todo-of]')).some(under))) found = id;
  }
  // Behind a side panel or a bar, which lie over the board, it is out of sight (the dragged block is on the board itself).
  return found && canvasEl.contains(document.elementFromPoint(clientX, clientY)) ? found : null;
}

/** The loose checklist whose title row or items are under the pointer (its header counts as part of it since the title moved onto the button row, job 186), for pouring a dragged list into. */
export const listUnder = (clientX: number, clientY: number) => looseUnder('todo', clientX, clientY);

/** The loose board card under the pointer, for moving what is dragged to the board it opens. */
export const boardCardUnder = (clientX: number, clientY: number) => looseUnder('board', clientX, clientY);

/** Where in a column a card dropped at this height goes. */
export function dropIndex(columnId: string, clientY: number): number {
  const col = columnElements().find((el) => el.dataset.colId === columnId);
  if (!col) return 0;
  const els = Array.from(col.querySelectorAll<HTMLElement>('[data-card-id]'));
  const middles = els.map((el) => {
    const r = el.getBoundingClientRect();
    return r.top + r.height / 2;
  });
  const i = insertIndex(clientY, middles);
  // An older board can keep its Completed record in a column, not drawn: count by the cards' own
  // places in the column (without the one being dragged), not by what is drawn.
  const { board, ui } = appStore.getState();
  const rest = (board.columns[columnId]?.cardIds ?? []).filter((id) => id !== ui.drag?.id);
  // Before the first drawn card from here on that is in the column's list, else at its end.
  const before = els.slice(i).map((el) => rest.indexOf(el.dataset.cardId!)).find((n) => n >= 0);
  return before ?? rest.length;
}

const REVEAL_MARGIN = 40;

type Box = { left: number; top: number; right: number; bottom: number };

/** The part of the board nothing lies over: clear of the side panels and the Checklist panel. */
function openArea(canvas: Element): Box {
  const c = canvas.getBoundingClientRect();
  const area = { left: c.left, right: c.right, top: c.top, bottom: c.bottom };
  for (const panel of document.querySelectorAll('.side-panel, .history-panel, .checklist-panel')) {
    const p = panel.getBoundingClientRect();
    if (p.left + p.width / 2 < c.left + c.width / 2) area.left = Math.max(area.left, p.right);
    else area.right = Math.min(area.right, p.left);
  }
  return area;
}

/** How far to pan for `box` to be in `area`. The bottom controls only take room from what ends up beside them. */
function moveIntoView(box: Box, area: Box) {
  const x = panToShow(box, area, REVEAL_MARGIN).x;
  let bottom = area.bottom;
  for (const control of document.querySelectorAll('.corner-controls > *')) {
    const r = control.getBoundingClientRect();
    if (r.width && r.left < box.right + x && r.right > box.left + x) bottom = Math.min(bottom, r.top + REVEAL_MARGIN - 8);
  }
  return { x, y: panToShow(box, { ...area, bottom }, REVEAL_MARGIN).y };
}

/**
 * Pans the board so `el` is on screen where nothing lies over it (owner request, 2027-01-03), and then `cursor`'s box
 * too, for a block taller than the window, whose top alone would show. Both in one pan: the board on screen has not
 * moved yet when a second one would measure it.
 */
export function keepInView(el: Element, cursor?: () => Box) {
  const canvas = canvasEl ?? document.querySelector<HTMLElement>('[data-testid="canvas"]');
  if (!canvas?.contains(el)) return;
  wake(el); // a far card isn't laid out until drawn (farAway.ts)
  const area = openArea(canvas);
  const move = moveIntoView(el.getBoundingClientRect(), area);
  if (cursor) {
    const b = cursor();
    const more = moveIntoView({ left: b.left + move.x, right: b.right + move.x, top: b.top + move.y, bottom: b.bottom + move.y }, area);
    move.x += more.x;
    move.y += more.y;
  }
  panBoard(move.x, move.y);
}

const GLIDE_MS = 200;
let glideTimer = 0;
const root = () => document.documentElement;

/** True while a board move started by `glideBoard` is still sliding (positions on screen are not final yet). */
export const isGliding = () => 'glide' in root().dataset;

/** Stop a slide where it is going: the board is at its final place at once (a touch on the board, or a new move measuring it). */
export function finishGlide() {
  clearTimeout(glideTimer);
  delete root().dataset.glide;
}

/**
 * Run `move` (a pan or zoom of the board) so the board slides there briefly instead of jumping
 * (the `data-glide` rule in styles.css); at once with reduced motion.
 */
export function glideBoard(move: () => void) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return move();
  root().dataset.glide = '';
  move();
  glideTimer = window.setTimeout(finishGlide, GLIDE_MS + 40);
}

/**
 * Move the board so `el` sits in the middle of what can be seen (above a phone's keyboard),
 * zooming in to 60% first when the board is zoomed out below that to read (search).
 */
export function revealOnBoard(el: Element) {
  const canvas = canvasEl ?? document.querySelector<HTMLElement>('[data-testid="canvas"]');
  if (!canvas) return;
  wake(el); // a match in a far card: draw the card, so the match is where it really is
  const c = canvas.getBoundingClientRect();
  const v = window.visualViewport;
  const bottom = Math.min(c.bottom, v ? v.offsetTop + v.height : c.bottom);
  const centre = { x: c.left + c.width / 2, y: (c.top + bottom) / 2 };
  const zoom = drawnZoom();
  if (!isListed() && zoomForFind(zoom) !== zoom) {
    const r = el.getBoundingClientRect();
    appStore.zoomAt({ x: r.left + r.width / 2 - c.left, y: r.top + r.height / 2 - c.top }, zoomForFind(zoom) / zoom);
  }
  const r = el.getBoundingClientRect();
  panBoard(Math.round(centre.x - (r.left + r.width / 2)), Math.round(centre.y - (r.top + r.height / 2)));
}
