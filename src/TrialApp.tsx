import { App } from './App';
import { BOARD_KEY } from './model/persist';
import { NOT_NOW_KEY, TRIAL, trialStorage } from './model/trialKey';
import { readWorkspace } from './model/workspace';
import { appStore } from './store/appStore';
import { deviceStorage } from './store/env';
import { localVersionStore, startVersions } from './store/versions';
import { flushWhenHidden } from './sync/pageHide';

// A board to try before signing in (?try on the app's address; owner request, 2027-01-02): the whole app with nobody
// signed in, kept in this browser only (appStore.ts gives it a place of its own there). None of the sign-in or sync code
// is loaded, so nothing of it can be sent. After signing in it is offered to the account (src/sync/trialOffer.ts).

const signInPage = import.meta.env.BASE_URL;

/** To the sign-in screen. It takes the trial's place in the browser's history, so Back never brings back a page still holding a board that was added since. */
function signIn() {
  appStore.flush();
  // Asked for, so it is offered again even after a "Not now".
  deviceStorage()?.removeItem(NOT_NOW_KEY);
  location.replace(signInPage);
}

/** Call once, before the trial is drawn. */
export function startTrial() {
  flushWhenHidden(document, window, appStore.flush);
  const device = deviceStorage();
  if (device) startVersions(appStore, localVersionStore(trialStorage(device)));
  // Two tabs on it show the same board, so neither saves an older one over the other's. Once it was added to an account it is gone here too.
  window.addEventListener('storage', (e) => {
    if (e.key !== TRIAL + BOARD_KEY && e.key !== null) return;
    if (!e.newValue) return location.replace(signInPage);
    const ws = readWorkspace(e.newValue)?.ws;
    if (ws) appStore.replaceWorkspace(ws);
  });
}

export const TrialApp = () => <App onSignIn={signIn} />;
