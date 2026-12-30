import { useEffect } from 'react';
import { addressFromTransfer } from '../model/media';
import { isSafePlainPaste, splitLinesForPaste } from '../model/splitPaste';
import { announce } from '../store/announce';
import { appStore } from '../store/appStore';
import { snapshotCardForOffer, splitPaste } from '../store/splitPaste';
import { clientToBoard } from './canvasDom';
import { isTextField, panelCovers } from './textField';
import { BLOCKS_MARKER, markerWritten, toast } from './useShortcuts';

const NO_FILES = 'Images from your computer can’t be added yet. Paste a web address instead.';

// An old version being looked at, and the Journal and Habits panels: keys in the panels never act on the board behind them, even when focus is on the page itself; nor does a paste.
const inJournalOrHabits = () => {
  const { sidePanel, preview } = appStore.getState().ui;
  return preview !== null || sidePanel === 'journal' || sidePanel === 'habits';
};

/**
 * A web address pasted or dropped on the board becomes a link card (job 124). Nothing is uploaded:
 * a picture or video is shown from its address (CardView). A file from the computer only gets a
 * friendly note. Typing in a text field, the side panels and old versions are left alone. The
 * board's own copy and paste handles its keys first (useShortcuts), so it wins over an address.
 */
export function useDropPaste() {
  useEffect(() => {
    const free = (target: EventTarget | null) =>
      !isTextField(target) && !panelCovers() && !(target instanceof Element && target.closest('.side-panel, .checklist-panel')) && !inJournalOrHabits();
    const get = (dt: DataTransfer) => (type: string) => dt.getData(type);
    const hasFile = (dt: DataTransfer) => dt.files.length > 0 || [...dt.items].some((i) => i.kind === 'file');

    const onPaste = (e: ClipboardEvent) => {
      const dt = e.clipboardData;
      if (!dt || !free(e.target)) return;
      // Blocks copied in the app are pasted only while they are the newest copy: the marker is still on the clipboard.
      if ((dt.types.includes(BLOCKS_MARKER) || !markerWritten) && appStore.paste()) return e.preventDefault();
      const address = addressFromTransfer(get(dt));
      if (address) {
        appStore.addLinkCard(address);
      } else if (hasFile(dt)) {
        toast(NO_FILES);
      } else {
        const plain = dt.getData('text/plain');
        if (!isSafePlainPaste(plain)) return;
        const cardId = appStore.addPastedNote(plain);
        if (!cardId) return;
        const lines = splitLinesForPaste(plain);
        if (lines.length >= 2) {
          const state = appStore.getState();
          const card = state.board.cards[cardId];
          if (card?.kind === 'note') {
            splitPaste.offer({
              cardId,
              boardId: state.boards.open,
              cardSnapshot: snapshotCardForOffer(card),
              cardCount: Object.keys(state.board.cards).length,
              colCount: Object.keys(state.board.columns).length,
              lines,
            });
            announce(`Pasted as 1 note. Split into ${lines.length} cards available.`);
          }
        }
      }
      e.preventDefault();
    };
    // Only the board is a drop target; elsewhere (and over a text field) the browser does what it always did.
    const onBoard = (e: DragEvent) => !!e.dataTransfer && free(e.target) && e.target instanceof Element && e.target.closest('[data-testid="canvas"]') !== null;
    const onDragOver = (e: DragEvent) => {
      const types = e.dataTransfer?.types ?? [];
      if (onBoard(e) && ['Files', 'text/uri-list', 'text/plain'].some((t) => types.includes(t))) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt || !onBoard(e)) return;
      const address = addressFromTransfer(get(dt));
      if (address) appStore.addLinkCard(address, clientToBoard(e.clientX, e.clientY), (e.target as Element).closest<HTMLElement>('[data-col-id]')?.dataset.colId);
      else if (hasFile(dt)) toast(NO_FILES);
      else return;
      e.preventDefault();
    };
    document.addEventListener('paste', onPaste);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
    return () => {
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('dragover', onDragOver);
      document.removeEventListener('drop', onDrop);
    };
  }, []);
}
