import { useEffect, useRef } from 'react';
import { blockOf, shownName } from '../model/board';
import { appStore, useAppState } from '../store/appStore';
import { blocksText } from '../store/actions/blocks';
import { MOVE_FULL_NOTE } from '../store/actions/moveToBoard';
import { collab } from '../sync/collabSession';
import { useEscapeLayer } from './escapeLayer';
import { CloseIcon, ShareIcon } from './icons';
import { arrowThroughMenu } from './menuArrows';
import { useCoverBoard } from './textField';

/**
 * Move to board (roadmap #21, owner request 2027-01-02): opened from the Arrange menu (on a phone, ⋯). The boards as in the
 * Boards menu; picking one moves the selected cards and containers there. A bottom sheet on a phone, like Trash; Escape, ×,
 * or a press outside closes it. This board, and any that can't take them, are faded.
 */
export function MoveDialog() {
  const open = useAppState((s) => s.ui.moveOpen);
  const any = useAppState((s) => s.ui.selection.some((id) => blockOf(s.board, id)));
  // Someone else deleted what was selected meanwhile: nothing left to move.
  useEffect(() => {
    if (open && !any) appStore.closeMove();
  }, [open, any]);
  return open && any ? <Dialog /> : null;
}

function Dialog() {
  const backdrop = useRef<HTMLDivElement>(null);
  useCoverBoard(backdrop);
  const board = useAppState((s) => s.board);
  const boards = useAppState((s) => s.boards);
  const shares = useAppState((s) => s.ui.shares);
  const known = useAppState((s) => s.ui.sharesKnown);
  const selection = useAppState((s) => s.ui.selection);
  const ids = selection.filter((id) => blockOf(board, id));
  const rows = appStore.moveTargets(ids);
  const title = `Move ${blocksText(board, ids)} to…`;
  const close = appStore.closeMove;
  const move = (to: string) => {
    if (appStore.moveToBoard(ids, to) !== 'full') return;
    close();
    collab.setNotice(MOVE_FULL_NOTE);
  };
  // Focus on the first board that can take them, else on ×.
  useEffect(() => {
    const panel = backdrop.current;
    (panel?.querySelector<HTMLElement>('.move-board:not([aria-disabled])') ?? panel?.querySelector<HTMLElement>('.icon-button'))?.focus({ preventScroll: true });
  }, [known]);
  useEscapeLayer(
    true,
    () => {
      close();
      return true;
    },
    'modal',
  );
  return (
    <div ref={backdrop} className="shortcuts-backdrop templates-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <section className="shortcuts-panel templates-panel trash-panel" role="dialog" aria-modal="true" aria-label={title}>
        <header className="shortcuts-header">
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" title="Close (Escape)" onClick={close}>
            <CloseIcon />
          </button>
        </header>
        {!known ? (
          <p className="trash-empty">Your shared boards are still loading. Try again in a moment.</p>
        ) : rows.length < 2 ? (
          <p className="trash-empty">This is your only board. Make another from the Boards menu first.</p>
        ) : (
          <div className="move-boards" role="menu" aria-label="Boards to move to" onKeyDown={arrowThroughMenu}>
            {rows.map(({ id, depth, takes }) => (
              <button key={id} type="button" role="menuitem" className="move-board" style={{ paddingLeft: 10 + depth * 16 }} aria-disabled={takes ? undefined : true} onClick={() => takes && move(id)}>
                <span className="move-board-name">{shownName(id === boards.open ? board.name : boards.others[id].name)}</span>
                {shares.some((s) => s.boards.includes(id)) && (
                  <span className="boards-shared" title="Shared">
                    <ShareIcon size={14} />
                  </span>
                )}
                {!takes && <span className="move-board-why">{id === boards.open ? 'This board' : 'Can’t go here'}</span>}
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
