import { useEffect } from 'react';
import { shownName } from '../model/board';
import { launchFrom, seenBy, sharedCard, sharedPreview, type Shared } from '../model/launch';
import { announce } from '../store/announce';
import { appStore } from '../store/appStore';
import { collab } from '../sync/collabSession';
import { ask } from './ConfirmDialog';
import { isPhone } from './usePhone';

/** Takes the launch out of the page's address, so a reload doesn't do it again. */
function clearAddress() {
  const url = new URL(location.href);
  for (const name of ['open', 'share-title', 'share-text', 'share-url']) url.searchParams.delete(name);
  history.replaceState(history.state, '', url.href);
}

/** A board that may only be viewed can't take a card: the person's own first board is opened instead. */
function leaveViewOnly() {
  if (appStore.viewOnly()) appStore.openBoard(appStore.getState().boards.home);
}

/**
 * Something shared from another app: asks first, naming the open board, since any link on the web can carry text
 * here and other people may see the open board. The address keeps it until that is answered: signed out meanwhile
 * (`gone`), it is asked about after signing in again.
 */
async function offerShared(shared: Shared, gone: () => boolean) {
  leaveViewOnly();
  const card = sharedCard(shared);
  const open = appStore.getState().boards.open;
  const seen = () => seenBy(open, appStore.getState().ui.shares, appStore.getState().ui.published);
  const said = seen();
  const name = shownName(appStore.boardName(open));
  const yes = await ask({ title: `Add to “${name}”?`, body: [sharedPreview(card), said].filter(Boolean).join('\n\n'), action: 'Add' });
  if (gone()) return;
  // While the question was open the board went away, became view-only, was shared or was published (from another device): ask again about how it is now.
  if (yes && (appStore.getState().boards.open !== open || appStore.viewOnly() || seen() !== said)) return offerShared(shared, gone);
  if (yes && !appStore.addShared(card)) return collab.setNotice('That couldn’t be added to your board. Reload the page to try again.');
  clearAddress();
  if (yes) announce(`Added to ${name}`);
}

/** Opened from a shortcut on the app's icon, or by sharing to BusyAnts from another app (model/launch.ts): done once, as the board opens. */
export function useLaunch() {
  useEffect(() => {
    const launch = launchFrom(location.search);
    if (!launch) return;
    let gone = false;
    let off = () => {};
    const start = () => {
      // Which boards are shared or published is needed first, to open the right Journal and to say who will see a shared card.
      // simple: waits as long as that takes; only a first sign-in on a slow connection is more than a moment.
      const { sharesKnown, publishedKnown } = appStore.getState().ui;
      if (!sharesKnown || ('share' in launch && !publishedKnown)) return;
      off();
      if ('share' in launch) return void offerShared(launch.share, () => gone);
      clearAddress();
      if (launch.open === 'journal') appStore.openJournal();
      else if (launch.open === 'checklist') appStore.openChecklist(isPhone());
      else {
        leaveViewOnly();
        appStore.openBrainDump();
      }
    };
    const timer = setTimeout(() => {
      off = appStore.subscribe(start);
      start();
    });
    return () => {
      gone = true;
      clearTimeout(timer);
      off();
    };
  }, []);
}
