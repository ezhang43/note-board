import { boardColors, dimmed, isDimming, NO_DIM, type DimFilter } from '../model/dim';
import { swatchFor } from '../model/theme';
import type { Board } from '../model/types';
import type { StillState } from '../store/screenWatch';
import { appStore, useAppState } from '../store/appStore';

/** The last answer, kept while the board and the filters stay the same: every card on the board asks. */
let last: { board: Board; filter: DimFilter; query: string; result: ReturnType<typeof dimmed> } | null = null;

function dimmedNow({ board, ui }: StillState) {
  const filter = ui.find?.dim ?? NO_DIM;
  const query = ui.find?.query ?? '';
  if (last?.board !== board || last.filter !== filter || last.query !== query) last = { board, filter, query, result: dimmed(board, filter, query) };
  return last.result;
}

/** Whether the card or container is dimmed by the filters in Search. */
export const useDimmed = (id: string) => useAppState((s) => !!s.ui.find?.dim && dimmedNow(s).ids.has(id));

/** Whether a filter is dimming cards now. */
export const useDimming = () => useAppState((s) => !!s.ui.find?.dim && isDimming(s.ui.find.dim, s.ui.find.query));

/** Dim all but (owner request 2027-01-02): filters in the Search bar that fade every card that doesn't match all of them. */
export function DimFilters() {
  const board = useAppState((s) => s.board);
  const filter = useAppState((s) => s.ui.find?.dim ?? NO_DIM);
  const query = useAppState((s) => s.ui.find?.query ?? '');
  const theme = useAppState((s) => s.view.theme);
  const { kept, total } = useAppState(dimmedNow);
  const typed = query.trim() !== '';
  const chip = (name: string, title: string, on: boolean, next: Partial<DimFilter>, ready = true) => (
    <button
      type="button"
      aria-pressed={on}
      aria-disabled={ready ? undefined : true}
      className={on ? 'find-scope-option on' : 'find-scope-option'}
      title={title}
      onMouseDown={(e) => e.preventDefault()} // the search box keeps the cursor
      onClick={() => ready && appStore.setDim({ ...filter, ...next })}
    >
      {name}
    </button>
  );
  return (
    <div className="find-dim" role="group" aria-label="Dim all but">
      <span className="find-dim-label" aria-hidden="true">
        Dim all but
      </span>
      {chip('Matches', typed ? 'Cards with the words you typed' : 'Type some words first', filter.words, { words: !filter.words }, typed || filter.words)}
      {chip('Open items', 'Checklists with something left to do', filter.open, { open: !filter.open })}
      {boardColors(board, filter.colors).map((key) => {
        const { label, bg, edge, text } = swatchFor(key, theme);
        const on = filter.colors.includes(key);
        return (
          <button
            key={key}
            type="button"
            className="find-dim-color"
            aria-label={label}
            title={label}
            aria-pressed={on}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => appStore.setDim({ ...filter, colors: on ? filter.colors.filter((c) => c !== key) : [...filter.colors, key] })}
          >
            <span style={{ background: bg, borderColor: on ? text : edge }} />
          </button>
        );
      })}
      <span className="find-dim-count" aria-live="polite">
        {!kept && total ? 'No cards match' : `${isDimming(filter, query) ? `${kept} of ` : ''}${total} card${total === 1 ? '' : 's'}`}
      </span>
    </div>
  );
}
