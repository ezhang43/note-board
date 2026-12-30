import { shownName } from '../model/board';
import { clonePublicBoard, parseCopyId, readPublicPage } from '../model/publicPage';
import type { PublicPageBackend } from '../store/publicServer';
import type { Store } from '../store/store';
import { collab } from './collabSession';

/**
 * Opened from a public page's "Copy to my BusyAnts" link (?copy=<pid>): fetches `published/{pid}`
 * read-only, verifies the owner opted in (`allowCopy === true`), clones it into a brand-new private
 * board with fresh ids, and opens it. Strips `copy` from the URL first so a reload never duplicates it.
 * Kept in its own module so `src/model/publicPage.ts` never enters the signed-out sign-in bundle.
 */
export function copyFromAddress(store: Store, backend: Pick<PublicPageBackend, 'readPublished'>) {
  const pid = parseCopyId(location.search);
  if (!pid || !backend.readPublished) return;
  const url = new URL(location.href);
  url.searchParams.delete('copy');
  history.replaceState(history.state, '', url.href);
  backend.readPublished(pid).then(
    (doc) => {
      const payload = readPublicPage(doc?.data ?? null);
      if (!payload) {
        collab.setNotice('This board couldn’t be copied. It may no longer be published.');
        return;
      }
      if (!payload.allowCopy) {
        collab.setNotice('Copying is turned off for this public page.');
        return;
      }
      store.addBoardFromCopy(clonePublicBoard(payload.board));
      collab.setNotice(`Copied “${shownName(payload.board.name)}” to your boards.`);
    },
    () => collab.setNotice('Couldn’t copy this board right now. Check your connection and try again.'),
  );
}
