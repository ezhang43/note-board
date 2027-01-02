import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { DRAG_THRESHOLD, ZOOM_STEP } from '../model/constants';
import { FONT_SCALE } from '../model/font';
import { isDoubleTap, pressKind, type Touch } from '../model/tapZoom';
import { blockOf } from '../model/board';
import { isBlank } from '../model/templates';
import { listOrder } from '../model/listOrder';
import { gridStyle, wheelPan, wheelPixels, wheelZoomFactor } from '../model/view';
import { appStore, useAppState, useDragState, useViewOnly, useViewState } from '../store/appStore';
import { BoardReadOnly } from './textBox';
import type { Point, View } from '../model/types';
import type { ItemDrag } from '../store/store';
import { canvasRect, clientToBoard, clientToCanvas, finishGlide, glideBoard, isListed, listScroll, setCanvasElement } from './canvasDom';
import { followEdges } from './edgeFollow';
import { ghostBeside, ghostExtra } from './itemDom';
import { CardView } from './CardView';
import { ColumnView } from './ColumnView';
import { EmptyStart } from './TemplatePicker';
import { wakeAll } from './farAway';
import { HOLD_MS } from './touchHold';
import { isTextField } from './textField';
import { useBoxButtons } from './useBoxButtons';
import { InListView, useListView } from './useListView';
import { usePhone } from './usePhone';

const NO_GUIDES: never[] = [];
const NEW_CARD_LABEL = { note: 'New note', todo: 'New checklist', link: 'New link', column: 'New container' } as const;

const NON_EMPTY_CANVAS = '[data-card-id], [data-col-id], .empty-start-inner, button, a, input, textarea, [contenteditable]';

export function Canvas() {
  const view = useViewState((s) => s.view);
  const snap = useAppState((s) => s.board.snap);
  const ref = useRef<HTMLDivElement>(null);

  const order = useAppState((s) => s.board.order);
  const phone = usePhone();
  const readOnly = useViewOnly();
  // Nothing drawn (a Completed record is kept but never drawn): show the template picks (not on an old version being looked at).
  const empty = useAppState((s) => isBlank(s.board) && !s.ui.preview);
  const draggedCard = useDragState((s) => (s.ui.drag?.kind === 'card' ? s.ui.drag.id : null));
  const columns = useAppState((s) => s.board.columns);
  // The phone's list (owner request 2027-01-02): these same cards, one under another (styles/canvas.css: .as-list).
  // The list never moves a card on the board; its scrolling is the phone's own, and the board's place and zoom wait unchanged.
  const listed = useListView();
  const openBoard = useAppState((s) => s.boards.open);
  const inList = useAppState((s) => (listed ? JSON.stringify(listOrder(s.board)) : '')); // one string, so only a new order draws this again
  // Every block is drawn here, in place, and stays where it is in the page when the order changes (a drop
  // brings its block to the front): moving an element in the DOM would cancel its glide into the grid and
  // restart a playing video. A card dragged out of a container isn't in the order yet: drawn loose, last,
  // under the same key. While one is dragged, `.dragging` lifts it with z-index.
  const domOrder = useRef<string[]>([]);
  const blockIds = useMemo(() => {
    const wanted = new Set(draggedCard ? [...order, draggedCard] : order);
    // Not while typing in the list: moving the card with the cursor in the page would take the cursor out of it.
    // simple: cards that change places meanwhile (an edit from another device) take them at the next change after it.
    const typing = isTextField(document.activeElement) && !!ref.current?.contains(document.activeElement);
    const kept = inList && !typing ? (JSON.parse(inList) as string[]) : domOrder.current.filter((id) => wanted.has(id));
    const placed = new Set(kept);
    return (domOrder.current = [...kept, ...[...wanted].filter((id) => !placed.has(id))]);
  }, [order, draggedCard, inList]);
  const land = useDragState((s) => s.ui.drag?.land ?? s.ui.newDrag?.land ?? null);
  const guides = useDragState((s) => s.ui.drag?.guides ?? NO_GUIDES);
  const newDrag = useAppState((s) => s.ui.newDrag);
  const resizeLabel = useAppState((s) => s.ui.resize);

  // Keep the store told how big the canvas is, so zoom buttons can zoom around its centre
  // and new blocks appear in the middle of the screen.
  useEffect(() => {
    const el = ref.current!;
    setCanvasElement(el);
    const update = () => appStore.setViewportSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    // The browser scrolls the board area by itself to keep a text cursor in view near its edge.
    // That would shift everything drawn on it away from the pointer (owner bug report: the
    // selection box sat above the pointer), so turn it into a pan of the board instead.
    const unscroll = () => {
      if (isListed()) return; // the phone's list does scroll
      const { scrollLeft: x, scrollTop: y } = el;
      if (!x && !y) return;
      el.scrollLeft = 0;
      el.scrollTop = 0;
      appStore.panBy(-x, -y);
    };
    el.addEventListener('scroll', unscroll);
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', unscroll);
      setCanvasElement(null);
    };
  }, []);

  // Blocks far off the screen aren't drawn (farAway.ts) and keep their size: a new text size, the phone
  // layout, view-only (no add rows) or a web font arriving changes every block's height, so draw them all again to measure them.
  useLayoutEffect(() => {
    if (ref.current) wakeAll(ref.current);
  }, [view.fontSize, phone, readOnly, listed]);
  useEffect(() => {
    const fonts = document.fonts;
    const redraw = () => ref.current && wakeAll(ref.current);
    fonts?.addEventListener('loadingdone', redraw);
    return () => fonts?.removeEventListener('loadingdone', redraw);
  }, []);

  // The list starts at its top, and so does the next board opened in it; the board itself is never scrolled.
  useLayoutEffect(() => {
    ref.current!.scrollTop = 0;
  }, [listed, openBoard]);
  useEffect(() => {
    if (!listed) return;
    const el = ref.current!;
    // A card just added (and so selected) comes into view: a new one goes at the end of the list.
    let before = appStore.getState();
    const unsubscribe = appStore.subscribe(() => {
      const last = before;
      const now = (before = appStore.getState());
      const id = now.ui.selection[0];
      if (!id || now.ui.selection === last.ui.selection || now.boards.open !== last.boards.open || blockOf(last.board, id)) return;
      requestAnimationFrame(() => el.querySelector(`[data-card-id="${CSS.escape(id)}"], [data-col-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
    });
    // A checklist item lifted by a finger moves with it, and the list stays still.
    const still = (e: TouchEvent) => {
      if (appStore.getState().ui.itemDrag && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', still, { passive: false });
    return () => {
      unsubscribe();
      el.removeEventListener('touchmove', still);
    };
  }, [listed]);

  // Opening the board shows what's on it, centred (owner request): once when the page loads, and
  // again if the online copy arrives on an empty screen. Waits two frames so real heights are known.
  useEffect(() => {
    if (!order.length) return;
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => appStore.showWholeBoard())));
    return () => cancelAnimationFrame(frame);
  }, []); // only on opening
  useEffect(() => {
    if (!appStore.takeCentreOnArrival()) return;
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => appStore.showWholeBoard())));
    return () => cancelAnimationFrame(frame);
  }, [order]);

  // Scroll / swipe pans; Ctrl+scroll / pinch zooms at the cursor. Listens on the window
  // (not passive) so Ctrl+scroll never zooms the whole browser page instead.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const el = ref.current;
      if (!el) return;
      const overCanvas = e.target instanceof Node && el.contains(e.target);
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (!overCanvas || isListed()) return;
        const r = el.getBoundingClientRect();
        const { dy } = wheelPixels(e, el.clientHeight);
        appStore.zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, wheelZoomFactor(dy));
        return;
      }
      if (!overCanvas || isListed()) return; // the list scrolls by itself
      e.preventDefault();
      const { x, y } = wheelPan(e, el.clientHeight);
      appStore.panBy(x, y);
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);

  // Phone (owner request): starting to edit in a card or container (the cursor coming in from outside
  // it, not moving between its own boxes) fills the screen's width with it, the tapped line staying put.
  useEffect(() => {
    if (!phone) return;
    const el = ref.current!;
    const onFocus = (e: FocusEvent) => {
      if (isListed()) return; // the list is always the screen's width
      const field = e.target;
      if (!(field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type !== 'checkbox'))) return;
      const block = field.closest<HTMLElement>('[data-card-id], [data-col-id]');
      if (!block) return;
      const top = block.closest<HTMLElement>('[data-col-id]') ?? block;
      if (e.relatedTarget instanceof Node && top.contains(e.relatedTarget)) return;
      // The top of the tapped block goes just under the top bar (12px to spare), so it shows above the keyboard.
      // A tall block's cursor line is kept clear of the keyboard afterwards (ItemBar), which wins.
      finishGlide(); // an earlier slide is over: measure where the block really is
      const c = el.getBoundingClientRect();
      const from = block.getBoundingClientRect().top - c.top;
      const to = Math.max(0, (window.visualViewport?.offsetTop ?? 0) - c.top) + 12;
      glideBoard(() => appStore.fitBlockWidth((block.dataset.cardId ?? block.dataset.colId)!, { from, to }));
    };
    // A tap near another card's (hidden) buttons selects that card, and the buttons then appear under
    // the finger: the browser aims the click at them. After a finger press, a click on a header button
    // counts only when the press began on that button (keyboard clicks, with no press, still do).
    let down: PointerEvent | null = null;
    const onDown = (e: PointerEvent) => {
      down = e;
      finishGlide(); // a touch on the board is never held back by a slide
    };
    const onClick = (e: MouseEvent) => {
      const press = down;
      down = null;
      const button = e.target instanceof Element ? e.target.closest('.card-header > .icon-button, .list-foot > .list-clean-up, .column-actions > .icon-button') : null;
      if (button && e.detail > 0 && press?.pointerType === 'touch' && !(press.target instanceof Node && button.contains(press.target))) e.stopPropagation();
    };
    el.addEventListener('focusin', onFocus);
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('click', onClick, true);
    return () => {
      el.removeEventListener('focusin', onFocus);
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('click', onClick, true);
    };
  }, [phone]);

  // Dragging empty space pans the board; holding Ctrl or Shift, or a finger that rested first, draws the selection box
  // (the middle button, or left and right together, always do: useBoxButtons).
  const drag = useRef<{ id: number; mode: 'pan' | 'marquee'; x: number; y: number; start: Point } | null>(null);
  // A finger on the empty board, for its taps: double tap makes a checklist, a long tap zooms out.
  const press = useRef<{ id: number; down: Touch; moved: boolean } | null>(null);
  const lastTap = useRef<Touch | null>(null);
  // Desktop double-click on empty canvas spawns a note (a finger's double tap makes a checklist instead: emptyTap).
  // Track the last two pointerdown presses across the entire canvas so a double-click starting on a
  // card/button (which click 1 removes) cannot turn click 2 into a stray empty-canvas note.
  const recentDowns = useRef<[{ empty: boolean; type: string; x: number; y: number; moved: boolean }, { empty: boolean; type: string; x: number; y: number; moved: boolean }]>([
    { empty: false, type: '', x: 0, y: 0, moved: false },
    { empty: false, type: '', x: 0, y: 0, moved: false },
  ]);
  // Shows the closed glove while the board is dragged with the mouse.
  const [panning, setPanning] = useState(false);
  // The selection box keeps moving the board at the screen edge (owner request).
  const edges = useRef<ReturnType<typeof followEdges> | null>(null);
  const marquee = useAppState((s) => s.ui.marquee);
  // An item dragged in the Checklist panel has its ghost drawn there (its list is on another board).
  const itemDrag = useAppState((s) => (s.ui.itemDrag && !s.ui.itemDrag.inPanel ? s.ui.itemDrag : null));

  // Touch screens (owner request): two fingers pinch to zoom and move together to pan, over cards
  // too. Listens before the blocks do; once a second finger lands, whatever the first one started
  // (a pan, a selection box, a block or item drag) is cancelled and the touches belong to the pinch
  // until every finger has lifted.
  useEffect(() => {
    if (listed) return; // the list has no zoom
    const el = ref.current!;
    const fingers = new Map<number, Point>();
    // The view and the two fingers (relative to the canvas) when the pinch began.
    let pinch: { view: View; from: [Point, Point] } | null = null;
    const pair = (): [Point, Point] => {
      const r = el.getBoundingClientRect();
      const [a, b] = [...fingers.values()];
      return [{ x: a.x - r.left, y: a.y - r.top }, { x: b.x - r.left, y: b.y - r.top }];
    };
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      // A first finger starts a new gesture: any finger still remembered never lifted as far as we saw (an app switch, a removed target).
      if (e.isPrimary) {
        fingers.clear();
        pinch = null;
      }
      // A tap on a card or container in between means the next tap on the board is not a double tap.
      if (e.target !== el && (e.target as Element).closest('[data-card-id], [data-col-id]')) lastTap.current = null;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        // A finger put back down after one lifted: carry on from the new pair.
        if (fingers.size === 2) pinch = { view: appStore.getState().view, from: pair() };
        return e.stopPropagation();
      }
      if (fingers.size < 2) return;
      pinch = { view: appStore.getState().view, from: pair() };
      e.stopPropagation();
      e.preventDefault();
      if (drag.current?.mode === 'marquee') appStore.endMarquee();
      edges.current?.stop();
      edges.current = null;
      drag.current = null;
      press.current = null;
      lastTap.current = null;
      for (const id of fingers.keys()) if (id !== e.pointerId) window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id, pointerType: 'touch' }));
    };
    const onMove = (e: PointerEvent) => {
      if (!pinch || !fingers.has(e.pointerId)) return;
      e.stopPropagation();
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // A third finger is ignored; the first two steer. One finger left over does nothing.
      if (fingers.size >= 2) appStore.pinchTo(pinch.view, pinch.from, pair());
    };
    const onUp = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId) || !pinch) return;
      e.stopPropagation();
      if (!fingers.size) pinch = null;
    };
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointermove', onMove, true);
    el.addEventListener('pointerup', onUp, true);
    el.addEventListener('pointercancel', onUp, true);
    return () => {
      el.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('pointermove', onMove, true);
      el.removeEventListener('pointerup', onUp, true);
      el.removeEventListener('pointercancel', onUp, true);
    };
  }, [listed]);

  function onPointerDownCapture(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const emptyHit = !(e.target instanceof Element && e.target.closest(NON_EMPTY_CANVAS));
    recentDowns.current = [recentDowns.current[1], { empty: emptyHit, type: e.pointerType, x: e.clientX, y: e.clientY, moved: false }];
  }

  // Blocks stop their own presses, so these handle presses on empty board.
  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || listed) return;
    const keep = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!keep) appStore.clearSelection();
    // Clicking the board takes focus away from any text field (e.g. the board name).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = clientToCanvas(e.clientX, e.clientY);
    // The board moves (a finger resting first, then moving, draws the box instead; so does a mouse with Ctrl or
    // Shift held, adding to the selection); a read-only board (job 161) has no selection box either.
    const finger = e.pointerType === 'touch';
    drag.current = { id: e.pointerId, mode: keep && e.pointerType === 'mouse' && !appStore.viewOnly() ? 'marquee' : 'pan', x: e.clientX, y: e.clientY, start: at };
    press.current = finger ? { id: e.pointerId, down: { x: e.clientX, y: e.clientY, t: Date.now() }, moved: false } : null;
    if (drag.current.mode === 'marquee') startBox(keep);
  }

  // In the list a press between the cards may be the start of a scroll: only a tap there lets go of the selection and the text.
  function onClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!listed || (e.target as Element).closest(NON_EMPTY_CANVAS)) return;
    appStore.clearSelection();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  // Drag a box; everything it touches is selected (Ctrl adds to the selection).
  function startBox(keep: boolean) {
    const d = drag.current!;
    appStore.startMarquee(d.start, keep);
    edges.current = followEdges((p, moved) => {
      // The box's starting corner stays on the same spot of the board as the board moves.
      d.start = { x: d.start.x + moved.dx, y: d.start.y + moved.dy };
      appStore.updateMarquee(d.start, clientToCanvas(p.clientX, p.clientY));
    });
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = press.current;
    const d = drag.current;
    if (p?.id === e.pointerId && !p.moved && Math.hypot(e.clientX - p.down.x, e.clientY - p.down.y) >= DRAG_THRESHOLD) {
      p.moved = true;
      // A finger that rested first, then moves, draws the selection box (owner decision, job 188: there is no Select tool to pick).
      if (d?.id === e.pointerId && d.mode === 'pan' && !appStore.viewOnly() && Date.now() - p.down.t >= HOLD_MS) {
        d.mode = 'marquee';
        startBox(false);
      }
    }
    if (!d || d.id !== e.pointerId) return;
    const latest = recentDowns.current[1];
    if (!latest.moved && Math.hypot(e.clientX - latest.x, e.clientY - latest.y) >= DRAG_THRESHOLD) {
      latest.moved = true;
    }
    if (d.mode === 'marquee') {
      edges.current?.track(e);
      return appStore.updateMarquee(d.start, clientToCanvas(e.clientX, e.clientY));
    }
    if (e.pointerType === 'mouse') setPanning(true); // the closed glove, from the first move
    appStore.panBy(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX;
    d.y = e.clientY;
  }

  // Touch screens, empty board only (owner requests): two quick taps close together make a new checklist there
  // (on a board that can't be changed they still zoom in one step), and a finger resting without moving zooms
  // out one step when it lifts (so a rest then a swipe still pans or draws the box).
  function emptyTap(e: React.PointerEvent<HTMLDivElement>) {
    const p = press.current;
    if (p?.id !== e.pointerId) return;
    press.current = null;
    const up = { x: e.clientX, y: e.clientY, t: Date.now() };
    const kind = pressKind(p.down, up, p.moved, HOLD_MS);
    const at = clientToCanvas(e.clientX, e.clientY);
    const double = kind === 'tap' && isDoubleTap(lastTap.current, p.down);
    if (kind === 'long') appStore.zoomAt(at, 1 / ZOOM_STEP);
    else if (double && (readOnly || appStore.viewOnly())) appStore.zoomAt(at, ZOOM_STEP);
    else if (double) appStore.addListAt(clientToBoard(e.clientX, e.clientY), phone);
    lastTap.current = kind === 'tap' && !double ? up : null;
  }

  function endDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === e.pointerId) finishDrag();
  }

  function finishDrag() {
    if (drag.current?.mode === 'marquee') appStore.endMarquee();
    edges.current?.stop();
    edges.current = null;
    drag.current = null;
    setPanning(false);
  }

  // The middle button, or the left and right together, draw the box from anywhere on the board, over blocks too
  // (owner request, job 193). Its drag has no pointer id of its own (-1).
  useBoxButtons(ref, {
    begin(x, y, keep) {
      if (isListed()) return;
      if (!keep) appStore.clearSelection();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      drag.current = { id: -1, mode: 'marquee', x, y, start: clientToCanvas(x, y) };
      startBox(keep);
    },
    move(e) {
      const d = drag.current;
      if (d?.id !== -1) return;
      edges.current?.track(e);
      appStore.updateMarquee(d.start, clientToCanvas(e.clientX, e.clientY));
    },
    end() {
      if (drag.current?.id === -1) finishDrag();
    },
  });

  function onDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (phone || readOnly || appStore.viewOnly()) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const [prev, curr] = recentDowns.current;
    if (!prev.empty || !curr.empty || prev.type === 'touch' || curr.type === 'touch' || prev.moved || curr.moved) return;
    if (e.target instanceof Element && e.target.closest(NON_EMPTY_CANVAS)) return;
    e.preventDefault();
    appStore.addNoteAt(clientToBoard(e.clientX, e.clientY));
  }

  const grid = gridStyle(view);
  const dot = snap ? 'var(--grid-dot)' : 'var(--grid-dot-faint)';

  return (
    <div
      ref={ref}
      className={`canvas${panning ? ' panning' : ''}${listed ? ' as-list' : ''}`}
      data-big-text={FONT_SCALE[view.fontSize] >= 2.25 ? '' : undefined}
      data-testid="canvas"
      role="main"
      aria-label={listed ? 'Board, as a list' : 'Board'}
      data-pan-x={view.panX}
      data-pan-y={view.panY}
      data-zoom={listed ? 1 : view.zoom}
      onPointerDownCapture={onPointerDownCapture}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => {
        emptyTap(e);
        endDrag(e);
      }}
      onPointerCancel={(e) => {
        press.current = null;
        lastTap.current = null;
        endDrag(e);
      }}
      onContextMenu={(e) => press.current && e.preventDefault()} // a long tap zooms; no copy / paste menu
      style={{
        // Text size on cards and containers (A− / A+).
        '--fs': FONT_SCALE[view.fontSize],
        backgroundImage: listed ? undefined : `radial-gradient(${dot} ${grid.dotRadius}px, transparent ${grid.dotRadius + 0.2}px)`,
        backgroundSize: `${grid.size}px ${grid.size}px`,
        backgroundPosition: `${grid.offsetX}px ${grid.offsetY}px`,
      } as CSSProperties}
    >
      {empty && !readOnly && <EmptyStart />}
      <div className="world" style={listed ? undefined : { transform: `translate(${view.panX}px, ${view.panY}px) scale(${view.zoom})` }}>
        <BoardReadOnly value={readOnly}>
          <InListView value={listed}>{blockIds.map((id) => (columns[id] ? <ColumnView key={id} id={id} /> : <CardView key={id} id={id} inColumn={false} />))}</InListView>
        </BoardReadOnly>
        {/* Alignment guides: where the dragged block lines up with another (owner request). */}
        {/* Keyed by place in the list: two guides can share axis, line and start (the block lined up
            with two others at once), and repeated keys made React leave old lines on the board. */}
        {guides.map((g, i) => (
          <div
            key={i}
            className={`align-guide ${g.axis}`}
            style={g.axis === 'x' ? { left: g.at, top: g.from, height: g.to - g.from } : { top: g.at, left: g.from, width: g.to - g.from }}
          />
        ))}
        {land && (
          <div
            className="landing-spot"
            data-testid="landing-spot"
            aria-hidden="true"
            style={{ left: land.x, top: land.y, width: land.w, height: land.h }}
          />
        )}
      </div>
      {newDrag?.at && (
        <div className="item-ghost" data-testid="new-card-ghost" style={{ left: newDrag.at.x + 14, top: newDrag.at.y + 10 }}>
          <span className="item-ghost-label">{NEW_CARD_LABEL[newDrag.kind]}</span>
        </div>
      )}
      {itemDrag && (
        // By mouse it is drawn on the page, as in the Checklist panel, so it stays in sight over the calendar's days.
        <div className={itemDrag.lift ? 'item-ghost moving lifted' : 'item-ghost moving panel-ghost'} data-testid="item-ghost" style={itemGhostStyle(itemDrag)}>
          <span className="item-ghost-label">{itemDrag.label}</span>
          {ghostExtra(itemDrag) && <span className="item-ghost-extra">{ghostExtra(itemDrag)}</span>}
        </div>
      )}
      {marquee && (
        <div
          className="marquee"
          data-testid="marquee"
          aria-hidden="true"
          style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
        />
      )}
      {resizeLabel && (
        <div className="size-label" data-testid="size-label" style={{ left: resizeLabel.labelAt.x, top: resizeLabel.labelAt.y }}>
          {resizeLabel.label}
        </div>
      )}
    </div>
  );
}

/**
 * Where the dragged items' label is, moved by `translate` (not left / top, so nothing is laid out again
 * as the finger moves). By mouse it trails the pointer. Lifted by a finger it is the row's width, kept on
 * the screen, sitting on the finger's line, a little above it, so the gap opening under the finger stays in view.
 */
function itemGhostStyle({ at, lift }: ItemDrag): CSSProperties {
  const canvas = canvasRect();
  if (!lift) return { translate: ghostBeside((canvas?.left ?? 0) + at.x, (canvas?.top ?? 0) + at.y - listScroll()) };
  const x = Math.max(8, Math.min(at.x - lift.width / 2, (canvas?.width ?? Infinity) - lift.width - 8));
  return { width: lift.width, translate: `${x}px max(8px, calc(${at.y + 12}px - 100%))` };
}
