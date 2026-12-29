import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MAX_SIZE, MIN_SIZE, SIZE_STEPS, parseTypedSize } from '../model/richText';
import { useEscapeLayer } from './escapeLayer';

// The size box (owner request 2026-10-30, "Number box, like Google Docs"; typeable 2026-12-14): − , a typeable
// size box in px, +, and the list of sizes under the number. The Journal's Formatting bar and the small format bar
// both use it (owner request 2026-11-19).

interface Props {
  /** The size shown, in px; null when the selection has more than one (the box is then empty). */
  px: number | null;
  /** Whether the list is open; `onToggle` opens or shuts it. */
  open: boolean;
  onToggle: () => void;
  onStep: (dir: 1 | -1) => void;
  onPick: (px: number) => void;
  /** Applies a typed size on blur without pulling focus back. Defaults to `onPick`. */
  onBlurPick?: (px: number) => void;
  /** Closes the list / returns focus when Enter is pressed on invalid text. */
  onDone?: () => void;
}

export function SizeBox({ px, open, onToggle, onStep, onPick, onBlurPick, onDone }: Props) {
  const mixed = px === null;
  const shown = mixed ? '' : String(px);
  const [draft, setDraft] = useState(shown);
  const [focused, setFocused] = useState(false);
  const dirty = useRef(false);
  const cancelled = useRef(false);

  // Sync displayed value when `px` changes externally (stepping, picking, selection change).
  useEffect(() => {
    setDraft(shown);
    dirty.current = false;
  }, [shown]);

  // Cancel any uncommitted typed draft before the parent's Escape handler closes the list / menu / bar.
  useEscapeLayer(focused, () => {
    if (dirty.current) {
      cancelled.current = true;
      dirty.current = false;
      setDraft(shown);
    }
    return false;
  });

  const canDown = mixed || px > MIN_SIZE;
  const canUp = mixed || px < MAX_SIZE;

  const commit = (viaBlur: boolean) => {
    const raw = draft;
    dirty.current = false;
    const parsed = parseTypedSize(raw);
    if (parsed !== null) {
      setDraft(String(parsed));
      (viaBlur ? (onBlurPick ?? onPick) : onPick)(parsed);
    } else {
      setDraft(shown);
      if (!viaBlur) onDone?.();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!dirty.current && !open) {
        onToggle();
        return;
      }
      commit(false);
    }
  };

  return (
    // aria-disabled, not disabled, at 8 and 72: a press on a disabled button may not reach the bar's keep in every
    // browser, and would take the cursor out of the text.
    <div className="jt-size" role="group" aria-label="Text size">
      <button type="button" aria-label="Smaller" title="Smaller" aria-disabled={!canDown} onClick={() => canDown && onStep(-1)}>
        −
      </button>
      <input
        type="text"
        inputMode="numeric"
        role="combobox"
        className="jt-size-box"
        aria-label={mixed ? 'Size: mixed' : `Size ${px}`}
        title="Choose a size"
        aria-expanded={open}
        aria-autocomplete="list"
        value={draft}
        onFocus={(e) => {
          cancelled.current = false;
          setFocused(true);
          e.currentTarget.select();
        }}
        onClick={(e) => {
          e.currentTarget.select();
          onToggle();
        }}
        onChange={(e) => {
          dirty.current = true;
          setDraft(e.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setFocused(false);
          if (cancelled.current) {
            cancelled.current = false;
            return;
          }
          if (dirty.current) commit(true);
        }}
      />
      <button type="button" aria-label="Larger" title="Larger" aria-disabled={!canUp} onClick={() => canUp && onStep(1)}>
        +
      </button>
      {open && (
        <div className="jt-sizes" role="group" aria-label="Sizes">
          {SIZE_STEPS.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={!mixed && px === n}
              onClick={() => {
                dirty.current = false;
                onPick(n);
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
