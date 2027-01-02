import { flushSync } from 'react-dom';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyEvent } from 'react';
import { fontChoices, FONTS, plainPx, sizesOf, styleOf, TEXT_PX, type Box, type TextFont } from '../model/textStyle';
import type { FormatAsk } from '../store/actions/format';
import { appStore, storeOfCard, useAppState, useViewOnly, useViewState } from '../store/appStore';
import { useEscapeLayer } from './escapeLayer';
import { SizeBox } from './SizeBox';
import { boxKey, focusedBox } from './textBox';
import { isTextField, panelCovers } from './textField';

// The small format bar (owner request): shows above a text box when some of its text is
// highlighted, or above selected checklist items. Its buttons format whole text boxes.
// It stays out of the way (owner, 2026-11-02): never while the mouse is still dragging a highlight, it appears
// PAUSE ms after the highlight stops changing (mouse released, keys stopped), and goes at once when the person
// types, deletes, cuts or copies. Alt+F10 shows it at once.
// From the keyboard (job 174): Alt+F10 moves into it; arrows and Tab go round it; Escape goes back to the text.

interface Target {
  boxes: Box[];
  /** Screen position of what it formats: the bar sits just above it (or below, near the top). */
  left: number;
  top: number;
  bottom: number;
}

/** The card a text box is on (none for a column title): which board's store formats it. */
const boxCard = (box: Box | undefined) => (box && 'cardId' in box ? box.cardId : null);

/** What the bar would format right now, if anything. */
function findTarget(): Target | null {
  const typing = focusedBox();
  if (typing) {
    const { field, box } = typing;
    if (field.selectionStart === field.selectionEnd) return null;
    const r = field.closest('[data-box]')!.getBoundingClientRect();
    return { boxes: [box], left: r.left, top: r.top, bottom: r.bottom };
  }
  const sel = appStore.getState().ui.itemSel;
  if (!sel) return null;
  const rows = [...document.querySelectorAll('.todo-item.picked')].map((el) => el.getBoundingClientRect());
  if (!rows.length) return null;
  return {
    boxes: storeOfCard(sel.cardId).selectedBoxes(), // items picked in the Checklist panel are on its board
    left: Math.min(...rows.map((r) => r.left)),
    top: Math.min(...rows.map((r) => r.top)),
    bottom: Math.max(...rows.map((r) => r.bottom)),
  };
}

/** Which text is highlighted where, to tell a real change of highlight from a selectionchange that moved nothing. */
function highlightSig(): string {
  const typing = focusedBox();
  return typing ? `${boxKey(typing.box)}:${typing.field.selectionStart}-${typing.field.selectionEnd}` : '';
}

/** While the keyboard is in the bar, the text it formats has lost focus: the bar must stay. */
const focusInBar = () => document.activeElement?.closest('.format-bar') != null;

/** Prefer the open Focus Modal when looking up twin [data-box] elements so the bar stays on the modal copy. */
const boxScope = () => document.querySelector('.focus-modal') ?? document;

/** The same boxes, at their new place (after undo, zoom or a resize); gone when one of them is. */
function refollow(t: Target): Target | null {
  const scope = boxScope();
  const rects = t.boxes.map((b) => scope.querySelector(`[data-box="${CSS.escape(boxKey(b))}"]`)?.getBoundingClientRect());
  if (rects.some((r) => !r)) return null;
  const r = rects as DOMRect[];
  return { boxes: t.boxes, left: Math.min(...r.map((x) => x.left)), top: Math.min(...r.map((x) => x.top)), bottom: Math.max(...r.map((x) => x.bottom)) };
}

const BAR_H = 36;
const PAUSE = 250; // ms after the highlight settles

export function FormatBar() {
  // Redraw on any board, view or selection change, so the bar follows its text box.
  const board = useAppState((s) => s.board);
  const others = useAppState((s) => s.boards.others); // the Checklist panel's board is one of these
  const view = useViewState((s) => s.view);
  const itemSel = useAppState((s) => s.ui.itemSel);
  const [target, setTarget] = useState<Target | null>(null);
  const [shown, setShown] = useState(false);
  // `down`: a mouse button or finger is on the page. `waiting`: the highlight changed and the bar is due once it settles.
  const quiet = useRef({ timer: 0, down: false, waiting: false, sig: '', itemSig: '' });
  const viewOnly = useViewOnly();
  const [fontsOpen, setFontsOpen] = useState(false);
  const [sizesOpen, setSizesOpen] = useState(false);
  const [hovering, setHovering] = useState(false);
  const fontButton = useRef<HTMLButtonElement>(null);
  const fontMenu = useRef<HTMLDivElement>(null);
  // Where Alt+F10 (or a click on the size input) came from, so Escape or Enter can put the cursor and highlight back.
  const back = useRef<{ el: HTMLElement; start: number | null; end: number | null } | null>(null);
  const fromKeyboard = useRef(false);

  // After any board, view or selection change.
  const refresh = () => setTarget(focusInBar() ? (t) => t && refollow(t) : findTarget());
  useEffect(refresh, [board, others, view, itemSel]); // simple: `refresh` is new each render but only uses setTarget (stable)

  const q = quiet.current;
  /** The bar is due after the pause (if the highlight still exists by then). */
  const arm = () => {
    clearTimeout(q.timer);
    q.timer = window.setTimeout(() => {
      q.waiting = false;
      if (findTarget() || focusInBar()) setShown(true);
    }, PAUSE);
  };
  /** The highlight moved: hide the bar and bring it back after the pause, once the pointer is up. */
  const moved = () => {
    clearTimeout(q.timer);
    q.waiting = true;
    setShown(false);
    if (!q.down) arm();
  };
  /** Typed, deleted, cut or copied: hide, and stay hidden until the highlight changes again. */
  const hide = () => {
    clearTimeout(q.timer);
    q.waiting = false;
    setShown(false);
  };
  // Checklist items picked or unpicked, or the words highlighted changed. A new object with the same picks (after
  // formatting them) is not a change: the bar must stay under the person's pointer for the next click.
  useEffect(() => {
    const sig = JSON.stringify(itemSel);
    if (sig === q.itemSig) return;
    q.itemSig = sig;
    if (!focusInBar()) moved();
  }, [itemSel]);
  useEffect(() => () => clearTimeout(q.timer), []);

  useEffect(() => {
    const update = refresh;
    // Alt+F10 (as in Google Docs): into the bar, while some text is highlighted.
    const toBar = (e: KeyboardEvent) => {
      const blocked = panelCovers() && !document.activeElement?.closest('.focus-modal');
      if (e.key !== 'F10' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || blocked || focusInBar()) return;
      const t = findTarget();
      if (!t) return;
      // Alt+F10 doesn't wait for the pause: show the bar now, then step into it.
      clearTimeout(q.timer);
      q.waiting = false;
      flushSync(() => {
        setTarget(t);
        setShown(true);
      });
      const first = document.querySelector<HTMLElement>('.format-bar button');
      if (!first) return;
      e.preventDefault();
      const el = document.activeElement;
      const field = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el : null;
      back.current = el instanceof HTMLElement ? { el, start: field?.selectionStart ?? null, end: field?.selectionEnd ?? null } : null;
      fromKeyboard.current = true;
      first.focus();
    };
    // Text selection inside a field changes without any store change.
    const later = () => setTimeout(update, 0);
    const changed = () => {
      update();
      const sig = highlightSig();
      if (sig === q.sig || focusInBar()) return;
      q.sig = sig;
      // No text box has a highlight any more (focus left it for the picked items, say): the picked items arm the bar
      // themselves, and this late event must not hide a bar that is already showing for them.
      if (sig) moved();
    };
    const press = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('.format-bar'))) q.down = true;
    };
    const release = () => {
      q.down = false;
      if (q.waiting) arm();
    };
    const typing = (e: KeyboardEvent) => {
      if (focusInBar() || e.altKey) return;
      const k = e.key;
      const mod = e.ctrlKey || e.metaKey;
      // In a text box any character types; with picked items only a word highlight is typed over (a letter that is
      // just a board shortcut, like "q", leaves the bar alone).
      const types = isTextField(e.target) || !!appStore.getState().ui.itemSel?.words;
      const edit = mod ? k.length === 1 && 'xcv'.includes(k.toLowerCase()) : k === 'Backspace' || k === 'Delete' || (types && (k.length === 1 || k === 'Enter'));
      if (edit) hide();
    };
    document.addEventListener('selectionchange', changed);
    document.addEventListener('select', changed, true);
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    document.addEventListener('keydown', typing, true);
    document.addEventListener('keyup', update, true);
    document.addEventListener('focusout', later, true);
    document.addEventListener('keydown', toBar);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true); // the phone's list and the Checklist panel scroll under it
    return () => {
      document.removeEventListener('selectionchange', changed);
      document.removeEventListener('select', changed, true);
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('pointerup', release, true);
      document.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
      document.removeEventListener('keydown', typing, true);
      document.removeEventListener('keyup', update, true);
      document.removeEventListener('focusout', later, true);
      document.removeEventListener('keydown', toBar);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, []);

  // While hovering the bar, outline the boxes it will change, so it's clear the whole box changes.
  const keys = target?.boxes.map(boxKey).join('|') ?? '';
  useEffect(() => {
    if (!hovering || !keys) return;
    const scope = boxScope();
    const els = keys.split('|').flatMap((k) => [...scope.querySelectorAll(`[data-box="${CSS.escape(k)}"]`)]);
    els.forEach((el) => el.classList.add('format-target'));
    return () => els.forEach((el) => el.classList.remove('format-target'));
  }, [hovering, keys]);

  const inPanel = !!target && storeOfCard(boxCard(target.boxes[0])) !== appStore;
  const visible = shown && !!target && (!viewOnly || inPanel);
  useEffect(() => {
    if (!target) setShown(false);
  }, [target]);
  useEffect(() => {
    if (!visible) {
      setFontsOpen(false);
      setSizesOpen(false);
      setHovering(false);
    }
  }, [visible]);

  // Opened from the keyboard, the Font menu takes the keyboard (opened with the mouse it must not take the cursor).
  useEffect(() => {
    if (fontsOpen && focusInBar()) (fontMenu.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? fontMenu.current?.querySelector('button'))?.focus();
  }, [fontsOpen]);

  const restoreBack = () => {
    const to = back.current;
    back.current = null;
    fromKeyboard.current = false;
    if (to && to.el !== document.body && to.el.isConnected) {
      to.el.focus();
      if (to.start !== null && to.end !== null) (to.el as HTMLTextAreaElement).setSelectionRange(to.start, to.end);
    } else if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };
  /** Shut the size list; from Alt+F10 the keyboard stays on the size number, otherwise focus goes back to the text. */
  const closeSizes = () => {
    setSizesOpen(false);
    if (fromKeyboard.current) document.querySelector<HTMLElement>('.format-bar .jt-size-box')?.focus();
    else if (focusInBar()) restoreBack();
  };
  useEscapeLayer(visible, (e) => {
    if (!(e.target instanceof Element && e.target.closest('.format-bar'))) return false;
    if (fontsOpen) {
      setFontsOpen(false);
      fontButton.current?.focus();
      return true;
    }
    if (sizesOpen) {
      closeSizes();
      return true;
    }
    restoreBack();
    return true;
  });

  if (!visible) return null; // not yet (or no longer) due; nothing is formatted on a read-only board (job 161)
  const shownBoard = storeOfCard(boxCard(target.boxes[0])).getState().board;
  const now = styleOf(shownBoard, target.boxes[0]) ?? {};
  const px = sizesOf(shownBoard, target.boxes); // null when the boxes' sizes differ
  const font: TextFont = now.font ?? 'sans';
  const title = target.boxes.some((b) => plainPx(shownBoard, b) !== TEXT_PX);
  const fontVar = (f: TextFont) => (f !== 'sans' ? `var(--font-${f})` : title ? 'var(--display)' : 'var(--font)');
  // Above the text (below the toolbar); else below it if that fits on screen; the bar never covers the highlighted words.
  const above = target.top - BAR_H - 6;
  const up = above > 72;
  // Neither side fits (a very short window): below, held inside the window, and never up over the toolbar.
  const top = up ? above : Math.max(72, Math.min(target.bottom + 6, window.innerHeight - BAR_H - 8));
  const style: CSSProperties = { left: Math.max(8, target.left), top };
  const apply = (ask: FormatAsk) => storeOfCard(boxCard(target.boxes[0])).formatBoxes(target.boxes, ask);
  // Pressing a button must not take the cursor (or the highlighted text) away from the box; clicking the size input
  // takes focus so the user can type a size, remembering where to put the cursor back on Enter or Escape.
  const keep = (e: React.MouseEvent) => {
    if (e.target instanceof HTMLInputElement) {
      if (!focusInBar()) {
        fromKeyboard.current = false;
        const el = document.activeElement;
        const field = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el : null;
        back.current = el instanceof HTMLElement ? { el, start: field?.selectionStart ?? null, end: field?.selectionEnd ?? null } : null;
      }
      return;
    }
    e.preventDefault();
  };
  // Keyboard inside the bar: Tab goes round, arrows walk along (Escape is handled by useEscapeLayer above).
  const onKeyDown = (e: ReactKeyEvent<HTMLDivElement>) => {
    const here = document.activeElement as HTMLElement;
    // Tab goes round every control; in the open Font menu the arrows go up and down it, otherwise left and right along the bar.
    const controls = (within: ParentNode) => [...within.querySelectorAll<HTMLElement>('button, input')];
    const inMenu = !!fontMenu.current?.contains(here);
    let step = 0;
    let walk = controls(e.currentTarget);
    if (e.key === 'Tab') step = e.shiftKey ? -1 : 1;
    else if (inMenu) {
      walk = controls(fontMenu.current!);
      step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    } else {
      walk = walk.filter((b) => !fontMenu.current?.contains(b) && !b.closest('.jt-sizes')); // the bar, not its open lists
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (here instanceof HTMLInputElement) {
          const allSel = here.selectionStart === 0 && here.selectionEnd === here.value.length;
          const atEdge = e.key === 'ArrowLeft' ? here.selectionStart === 0 && here.selectionEnd === 0 : here.selectionStart === here.value.length && here.selectionEnd === here.value.length;
          if (allSel || atEdge) step = e.key === 'ArrowRight' ? 1 : -1;
        } else {
          step = e.key === 'ArrowRight' ? 1 : -1;
        }
      }
    }
    if (!step) return;
    e.preventDefault();
    walk[(walk.indexOf(here) + step + walk.length) % walk.length]?.focus();
  };

  return (
    <div
      // Held inside the window's right edge too (a phone): the bar's width is only known once it is drawn.
      ref={(el) => {
        if (el) el.style.left = `${Math.max(8, Math.min(target.left, window.innerWidth - el.offsetWidth - 8))}px`;
      }}
      className={up ? 'format-bar' : 'format-bar below'}
      role="toolbar"
      aria-label="Text format"
      style={style}
      onMouseDown={keep}
      onKeyDown={onKeyDown}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
    >
      <button type="button" className="fb-bold" aria-label="Bold" title="Bold (Ctrl+B)" aria-pressed={!!now.bold} onClick={() => apply('bold')}>
        B
      </button>
      <button type="button" className="fb-italic" aria-label="Italic" title="Italic (Ctrl+I)" aria-pressed={!!now.italic} onClick={() => apply('italic')}>
        I
      </button>
      <button type="button" aria-label="Underline" title="Underline (Ctrl+U)" aria-pressed={!!now.underline} onClick={() => apply('underline')}>
        <u>U</u>
      </button>
      <span className="fb-divider" />
      <SizeBox
        px={px}
        open={sizesOpen}
        onToggle={() => {
          setFontsOpen(false);
          setSizesOpen((o) => !o);
        }}
        onStep={(dir) => apply({ sizeStep: dir })}
        onPick={(n) => {
          apply({ size: n });
          closeSizes();
        }}
        onBlurPick={(n) => {
          apply({ size: n });
          setSizesOpen(false);
        }}
        onDone={closeSizes}
      />
      <span className="fb-divider" />
      <div className="fb-font">
        <button ref={fontButton} type="button" aria-label="Font" title="Font" aria-haspopup="menu" aria-expanded={fontsOpen} style={{ fontFamily: fontVar(font) }} onClick={() => {
            setSizesOpen(false);
            setFontsOpen((o) => !o);
          }}>
          {FONTS.find((f) => f.key === font)!.label} ▾
        </button>
        {fontsOpen && (
          <div ref={fontMenu} className="fb-font-menu" role="menu" aria-label="Fonts">
            {fontChoices(title, now.font).map((f) => (
              <button
                key={f.key}
                type="button"
                role="menuitemradio"
                aria-checked={font === f.key}
                style={{ fontFamily: fontVar(f.key) }}
                onClick={() => {
                  apply({ font: f.key });
                  if (focusInBar()) fontButton.current?.focus(); // from the keyboard: stay in the bar
                  setFontsOpen(false);
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
