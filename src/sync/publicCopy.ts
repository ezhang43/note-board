import { ask } from '../components/ConfirmDialog';
import { shownName } from '../model/board';
import { newId } from '../model/cards';
import { clonePublicBoard, parseCopyId, readPublicPage } from '../model/publicPage';
import { serializeWorkspace } from '../model/workspace';
import type { PublicPageBackend } from '../store/publicServer';
import type { Store } from '../store/store';
import { overLimit } from '../store/syncLimits';
import { collab } from './collabSession';

export interface CopyOptions {
  askUser?: (opts: { title: string; body: string; action: string }) => Promise<boolean>;
}

/**
 * Fetches `published/{pid}` read-only, verifies the owner opted in (`allowCopy === true`), checks
 * the visitor's 900,000-character online limit, confirms with the visitor before writing, verifies
 * the signed-in account hasn't changed, then clones the board into a brand-new private board.
 */
export async function copyBoardById(
  store: Store,
  backend: Pick<PublicPageBackend, 'readPublished'>,
  pid: string,
  opts: CopyOptions = {},
): Promise<boolean> {
  if (!backend.readPublished) return false;
  const startUid = collab.me()?.uid ?? null;
  const samePerson = () => (collab.me()?.uid ?? null) === startUid;
  const doc = await backend.readPublished(pid);
  if (!samePerson()) return false;
  const payload = readPublicPage(doc?.data ?? null);
  if (!payload) {
    collab.setNotice('This board couldn’t be copied. It may no longer be published.');
    return false;
  }
  if (!payload.allowCopy) {
    collab.setNotice('Copying is turned off for this public page.');
    return false;
  }
  const name = shownName(payload.board.name);
  const cloned = clonePublicBoard(payload.board);
  const fits = () => {
    const ws = store.workspace();
    return !overLimit(serializeWorkspace({ ...ws, boards: { ...ws.boards, [newId('b')]: cloned } }));
  };
  if (!fits()) {
    collab.setNotice(`Couldn’t copy “${name}”: adding it would pass your 900,000-character online limit.`);
    return false;
  }
  const hasSubBoards = Object.values(payload.board.cards).some((c) => c.kind === 'board');
  const body = hasSubBoards
    ? 'This makes an independent copy in your BusyAnts workspace. Nothing changes on the original page; sub-boards aren’t included.'
    : 'This makes an independent copy in your BusyAnts workspace. Nothing changes on the original page.';
  const askUser = opts.askUser ?? ask;
  const ok = await askUser({ title: `Copy “${name}” to your boards?`, body, action: 'Copy board' });
  if (!ok || !samePerson()) return false;
  if (!fits()) {
    collab.setNotice(`Couldn’t copy “${name}”: adding it would pass your 900,000-character online limit.`);
    return false;
  }
  store.addBoardFromCopy(cloned);
  collab.setNotice(`Copied “${name}” to your boards.`);
  return true;
}

/**
 * Opened from a public page's "Copy to my BusyAnts" link (?copy=<pid>): runs `copyBoardById` and
 * strips `?copy=` from the URL once settled (leaving it on transient connection failures so reload retries).
 * Kept in its own module so `src/model/publicPage.ts` never enters the signed-out sign-in bundle.
 */
export function copyFromAddress(store: Store, backend: Pick<PublicPageBackend, 'readPublished'>) {
  const pid = parseCopyId(location.search);
  if (!pid || !backend.readPublished) return;
  const stripCopyParam = () => {
    const url = new URL(location.href);
    if (!url.searchParams.has('copy')) return;
    url.searchParams.delete('copy');
    history.replaceState(history.state, '', url.href);
  };
  copyBoardById(store, backend, pid).then(
    () => stripCopyParam(),
    () => collab.setNotice('Couldn’t copy this board right now. Check your connection and try again.'),
  );
}
