import { use, useEffect, useLayoutEffect, type RefObject } from 'react';
import { appStore } from '../store/appStore';
import { isFar, wake, watchFar } from './farAway';
import { InListView } from './useListView';

/**
 * Tells the store how tall a block is drawn, so new blocks can be placed clear of it. In the phone's list,
 * where it is drawn as wide as the screen, that is how tall it would be on the board (measureForBoard).
 */
export function useMeasuredHeight(id: string, ref: RefObject<HTMLElement | null>, data: unknown) {
  const listed = use(InListView);
  useEffect(() => {
    const el = ref.current;
    if (listed && el) measureForBoard(el);
  }, [listed, ref, data]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (listed) {
      // Only a new height of the card itself counts. A far one (farAway.ts) is kept at whole pixels, so going far and being
      // drawn again changes it by a hair: measuring draws it, and would start that over, without end.
      let height = el.offsetHeight;
      const ro = new ResizeObserver(() => {
        if (isFar(el) || el.offsetHeight === height) return;
        height = el.offsetHeight;
        measureForBoard(el);
      });
      ro.observe(el);
      return () => ro.disconnect();
    }
    // A far block isn't drawn: its size then is only the one it is kept at, never a new height.
    const update = () => !isFar(el) && appStore.setMeasuredHeight(id, el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id, ref, listed]);
}

const waiting = new Set<HTMLElement>();

/**
 * Measures the block on the board that `el` is, or is in, at the size it has there, on the next frame, with
 * every other block waiting for it: `.board-size` takes them out of the list for that moment (styles/canvas.css).
 * So the blocks around one that grows, shrinks or is added in the list make room on the board as usual, and
 * nothing is moved by the heights the list draws.
 */
function measureForBoard(el: HTMLElement) {
  const block = el.closest<HTMLElement>('.world > *');
  if (!block) return;
  if (!waiting.size) requestAnimationFrame(measureWaiting);
  waiting.add(block);
}

function measureWaiting() {
  const blocks = [...waiting].filter((el) => el.isConnected);
  waiting.clear();
  const list = blocks[0]?.closest<HTMLElement>('.canvas.as-list');
  if (!list) return; // the board is shown again: its blocks measure themselves
  const at = list.scrollTop;
  blocks.forEach(wake);
  blocks.forEach((el) => el.classList.add('board-size'));
  const heights = blocks.flatMap((b) => [b, ...b.querySelectorAll<HTMLElement>('[data-card-id]')]).map((el) => [(el.dataset.cardId ?? el.dataset.colId)!, el.offsetHeight] as const);
  blocks.forEach((el) => el.classList.remove('board-size'));
  if (list.scrollTop !== at) list.scrollTop = at; // the list was shorter for a moment
  for (const [id, h] of heights) appStore.setMeasuredHeight(id, h);
}

/**
 * Lets a loose card or a container far outside the visible board go undrawn (farAway.ts). A change
 * to it (`data`: its card or container, a new object whenever it changes) or to a card inside it
 * draws it again first, so its new height is measured as usual and the blocks around make room.
 * simple: a height change from anything else (another board's name in a board card, a picture
 * loading in a far link card) is only measured once the block comes near, a screen before it shows,
 * when the blocks around make room as usual. Wake on those too if that ever leaves overlaps in view.
 */
export function useFarAway(ref: RefObject<HTMLElement | null>, data: unknown, watch = true) {
  const drawn = data != null; // the block draws nothing without its data: start watching once it does
  useEffect(() => {
    const el = ref.current;
    return el && watch ? watchFar(el) : undefined;
  }, [ref, watch, drawn]);
  useLayoutEffect(() => wake(ref.current), [ref, data]);
}
