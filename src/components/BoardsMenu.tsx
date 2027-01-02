import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { archivedBoards, tuckedBoards } from '../model/archive';
import { shownName } from '../model/board';
import { boardRights } from '../model/sharing';
import { activeTrash } from '../model/trash';
import { appStore, useAppState, useViewOnly } from '../store/appStore';
import { activeVersionStore, deleteBoardSafely } from '../store/versions';
import { collab } from '../sync/collabSession';
import { ArchivedDialog } from './ArchivedDialog';
import { ask } from './ConfirmDialog';
import { useEscapeLayer, useOutsidePointerDown } from './escapeLayer';
import { arrowThroughMenu } from './menuArrows';
import { BoardsIcon, CaretIcon, CloseIcon, ShareIcon } from './icons';
import { TemplatesDialog } from './TemplatesDialog';
import { TrashDialog } from './TrashDialog';

// Several boards, and boards inside boards (owner request, 2026-10-05): the Boards menu lists every
// board (boards inside another indented under it), opens one, makes a new board, adds a board
// inside this one, or deletes a board (never the home board). The path above the open board shows
// before its name, to go back out. Shared boards (owner request: editing together) are marked; only
// the person who shared one can delete it, and that deletes it for everyone. A deleted board waits in
// Trash for 30 days (job 376): the Trash row at the end opens it. An archived board (owner request,
// 2027-01-02) leaves the list with the boards inside it; the Archived row opens the list of those.

/** Boards button and menu. */
export function BoardsMenu({ labelled = true }: { labelled?: boolean }) {
  const [open, setOpen] = useState(false);
  // The "Start a board" dialog (templates), opened from a row in the menu; focus goes back to the button after.
  const [gallery, setGallery] = useState(false);
  // Trash (job 376), opened from its row in the menu; focus goes back to the button after.
  const [trashOpen, setTrashOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const viewOnly = useViewOnly();
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const closeGallery = useCallback(() => {
    setGallery(false);
    requestAnimationFrame(() => button.current?.focus());
  }, []);
  const closeTrash = useCallback(() => {
    setTrashOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  }, []);
  const closeArchive = useCallback(() => {
    setArchiveOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  }, []);
  const openId = useAppState((s) => s.boards.open);
  const home = useAppState((s) => s.boards.home);
  const openName = useAppState((s) => s.board.name);
  const others = useAppState((s) => s.boards.others);
  const shares = useAppState((s) => s.ui.shares);
  const trashCount = activeTrash(useAppState((s) => s.boards.trash), Date.now(), appStore.workspace().boards).length;

  // A click anywhere else, or Escape, closes the menu.
  useOutsidePointerDown(open, wrap, () => setOpen(false));
  useEscapeLayer(open, () => {
    setOpen(false);
    button.current?.focus();
    return true;
  });

  // The Journal and Habits panels' own boards stay out of the list (owner, 2026-10-18 and 2026-10-19), and so do archived ones.
  const rows = open ? appStore.listedBoards() : [];
  const archivedCount = open ? archivedBoards(appStore.workspace()).length : 0;
  const openTucked = open && tuckedBoards(appStore.workspace()).has(openId);
  const nameOf = (id: string) => shownName(id === openId ? openName : (others[id]?.name ?? ''));
  const pick = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  const remove = async (id: string) => {
    setOpen(false);
    wrap.current?.querySelector('button')?.focus(); // the menu goes: the question hands focus back to the Boards button
    const sharing = collab.sharing();
    const name = nameOf(id);
    const forEveryone = () => boardRights(appStore.getState().ui.shares, id, home).deleteForEveryone && !!collab.sharing();
    const everyone = forEveryone();
    // Deleting a board isn't on Ctrl+Z (Trash brings it back), so it always asks.
    const yes = await ask(
      everyone
        ? { title: `Delete “${name}” for everyone?`, body: 'It goes for everyone it’s shared with. Boards inside it are kept on your boards. Your copy waits in Trash for 30 days.', action: 'Delete board', cancel: 'Keep board', danger: true }
        : { title: `Delete “${name}”?`, body: appStore.deleteGoesToTrash(id) ? 'It waits in Trash for 30 days. Boards inside it are kept.' : 'It goes for everyone it’s shared with, and not to your Trash (it’s in a board someone shared with you). Boards inside it are kept.', action: 'Delete board', cancel: 'Keep board', danger: true },
    );
    // Only what was asked: not if the board went, or started or stopped being shared, meanwhile.
    if (!yes || !appStore.workspace().boards[id] || forEveryone() !== everyone) return;
    deleteBoardSafely(appStore, activeVersionStore(), id, sharing, Date.now, collab.publishing()).then(
      (done) => done || !appStore.workspace().boards[id] || collab.setNotice(`“${name}” wasn’t deleted: its sharing changed, or your shared boards are still loading. Try again in a moment.`),
      () => collab.setNotice(`“${name}” couldn’t be deleted. Check your connection and try again.`),
    );
  };

  // Duplicate this board (owner request, 2027-01-02): asks first, since the copy isn't on Ctrl+Z, then opens it.
  const duplicate = async () => {
    button.current?.focus(); // the menu goes: the question hands focus back to the Boards button
    const loading = () => collab.setNotice('Your shared boards are still loading. Try again in a moment.');
    if (!appStore.getState().ui.sharesKnown) return loading(); // the question says whether the board is shared
    const id = openId;
    const name = shownName(openName);
    const { inside, ticked, cleanedUp } = appStore.factsToDuplicate(id);
    let untick = false;
    const body = [
      'You get a separate copy with everything on it, and it opens straight away.',
      inside === 1 && 'The board inside it is copied too.',
      inside > 1 && `The ${inside} boards inside it are copied too.`,
      cleanedUp && 'Items you’ve already cleaned up aren’t copied.',
      shares.some((s) => s.boards.includes(id)) && 'The copy is yours alone: it isn’t shared.',
    ];
    const yes = await ask({
      title: `Duplicate “${name}”?`,
      body: body.filter(Boolean).join(' '),
      action: 'Duplicate',
      check: ticked ? { label: 'Untick everything in the copy', set: (on) => (untick = on) } : undefined,
    });
    if (!yes) return;
    const done = appStore.duplicateBoard(id, untick);
    if (done === 'copied') collab.setNotice(`You’re on the copy of “${name}”.`);
    if (done === 'loading') loading();
    if (done === 'full') collab.setNotice(`Couldn’t duplicate “${name}”: the copy would pass your 900,000-character online limit.`);
  };

  // Archiving asks nothing first: the board is unchanged, and the Archived row brings it back.
  const archive = () => {
    button.current?.focus(); // the menu goes
    const name = shownName(openName);
    if (appStore.archiveBoard(openId)) collab.setNotice(`“${name}” is archived. To bring it back: Boards › Archived.`);
  };
  const bringBack = () => {
    button.current?.focus();
    appStore.bringBackBoard(openId);
    collab.setNotice(`“${shownName(openName)}” is back in your boards.`);
  };

  return (
    <div
      className="boards-menu-wrap"
      ref={wrap}
      onKeyDown={(e) => {
        if (open) arrowThroughMenu(e);
      }}
    >
      <button
        ref={button}
        type="button"
        className={`tb-button quiet${labelled ? '' : ' icon-only'}`}
        aria-label="Boards"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Open, add or delete boards"
        onClick={() => setOpen((o) => !o)}
      >
        <BoardsIcon />
        {labelled && 'Boards'}
        {labelled && <CaretIcon />}
      </button>
      {open && (
        <div className="boards-menu" role="menu" aria-label="Boards">
          <div className="boards-list">
            {rows.map(({ id, depth }) => (
              <div key={id} className="boards-row" style={{ paddingLeft: depth * 16 }}>
                <button type="button" role="menuitem" className="boards-open" aria-current={id === openId ? 'true' : undefined} onClick={pick(() => appStore.openBoard(id))}>
                  {nameOf(id)}
                  {openTucked && id === openId && <span className="boards-tag">Archived</span>}
                  {shares.some((s) => s.boards.includes(id)) && (
                    <span className="boards-shared" title="Shared">
                      <ShareIcon size={14} />
                    </span>
                  )}
                </button>
                {appStore.canDeleteBoard(id) && (
                  <button type="button" className="icon-button" aria-label={`Delete board ${nameOf(id)}`} title="Delete this board" onClick={() => void remove(id)}>
                    <CloseIcon />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="boards-actions">
            {/* Not on a read-only board (job 161), where its card couldn't go. */}
            {!viewOnly && (
              <button type="button" role="menuitem" title="A new board inside this one, with a card here that opens it" onClick={pick(() => appStore.addBoardCard())}>
                Add a sub-board here
              </button>
            )}
            <button type="button" role="menuitem" aria-haspopup="dialog" title="A separate copy of this board, with everything on it" onClick={pick(() => void duplicate())}>
              Duplicate this board…
            </button>
            {appStore.canArchiveBoard(openId) && (
              <button type="button" role="menuitem" title="Take this board out of the menu, with everything on it kept" onClick={pick(archive)}>
                Archive this board
              </button>
            )}
            {openTucked && (
              <button type="button" role="menuitem" title="Put this board back in the menu" onClick={pick(bringBack)}>
                Bring this board back
              </button>
            )}
            <button type="button" role="menuitem" title="A new board on its own" onClick={pick(() => appStore.newBoard())}>
              New board
            </button>
            <button type="button" role="menuitem" aria-haspopup="dialog" title="Start a board from a ready-made one" onClick={pick(() => setGallery(true))}>
              New from a template…
            </button>
            {/* Only while something is archived. */}
            {archivedCount > 0 && (
              <button type="button" role="menuitem" aria-haspopup="dialog" className="boards-trash" title="Finished boards, kept out of the menu" onClick={pick(() => setArchiveOpen(true))}>
                Archived
                <span className="boards-trash-count">{archivedCount}</span>
              </button>
            )}
            {/* Only while something is in Trash. */}
            {trashCount > 0 && (
              <button type="button" role="menuitem" aria-haspopup="dialog" className="boards-trash" title="Deleted boards, kept for 30 days" onClick={pick(() => setTrashOpen(true))}>
                Trash
                <span className="boards-trash-count">{trashCount}</span>
              </button>
            )}
          </div>
        </div>
      )}
      {gallery && createPortal(<TemplatesDialog onClose={closeGallery} />, document.querySelector('.app') ?? document.body)}
      {archiveOpen && createPortal(<ArchivedDialog onClose={closeArchive} />, document.querySelector('.app') ?? document.body)}
      {trashOpen && createPortal(<TrashDialog onClose={closeTrash} />, document.querySelector('.app') ?? document.body)}
    </div>
  );
}

/** The boards above the open one ("Home ›"), each a button back to it. Nothing on a top board. */
export function BoardPath() {
  // Worked out again only when boards are added, removed, opened or changed elsewhere (not at every
  // edit of the open board): the boards above the open one never include it.
  const boards = useAppState((s) => s.boards);
  const path = useMemo(() => appStore.pathToOpen().slice(0, -1), [boards]);
  const names = path.map((id) => boards.others[id]?.name ?? '');
  if (!path.length) return null;
  return (
    <nav className="board-path" aria-label="Boards above this one">
      {path.map((id, i) => (
        <span key={id} className="board-path-step">
          <button type="button" className="board-path-link" aria-label={`Back to ${shownName(names[i])}`} title={`Back to ${shownName(names[i])}`} onClick={() => appStore.openBoard(id)}>
            {shownName(names[i])}
          </button>
          <span className="board-path-sep" aria-hidden="true">
            ›
          </span>
        </span>
      ))}
    </nav>
  );
}
