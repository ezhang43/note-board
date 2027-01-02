import { App } from './App';
import { ask } from './components/ConfirmDialog';
import { NOT_NOW_KEY, TOO_BIG_KEY } from './model/trialKey';
import { trialStorage } from './model/trialStorage';
import { appStore } from './store/appStore';
import { deviceStorage } from './store/env';
import { followOtherTabs, savedHere } from './store/trialTabs';
import { localVersionStore, startVersions } from './store/versions';
import { collab } from './sync/collabSession';
import { flushWhenHidden } from './sync/pageHide';

// A board to try before signing in (?try on the app's address; owner request, 2027-01-02): the whole app with nobody
// signed in, kept in this browser only (appStore.ts gives it a place of its own there). None of the sign-in or sync code
// is loaded, so nothing of it can be sent. After signing in it is offered to the account (src/sync/trialOffer.ts).

const signInPage = import.meta.env.BASE_URL;

/** To the sign-in screen. It takes the trial's place in the browser's history, so Back never brings back a page still holding a board that was added since. */
async function signIn() {
  appStore.flush();
  const device = deviceStorage(); // none where the browser blocks it: the note said so already
  if (
    device &&
    !savedHere(appStore, device) &&
    !(await ask({
      title: 'Sign in without the latest changes?',
      body: 'This browser couldn’t save them, perhaps because its storage is full, so they would be lost. To keep a copy, stay here and use File › Download backup first.',
      action: 'Sign in anyway',
      cancel: 'Stay here',
      danger: true,
    }))
  )
    return;
  // Asked for, so it is offered again even after a "Not now".
  device?.removeItem(NOT_NOW_KEY);
  device?.removeItem(TOO_BIG_KEY);
  location.replace(signInPage);
}

/** Call once, before the trial is drawn. */
export function startTrial() {
  flushWhenHidden(document, window, appStore.flush);
  const device = deviceStorage();
  if (device) startVersions(appStore, localVersionStore(trialStorage(device)));
  // Several tabs on it show the same boards, and go to the sign-in screen once it was added to an account.
  window.addEventListener('storage', followOtherTabs(appStore, () => location.replace(signInPage), undefined, () =>
    collab.setNotice('Another tab has a newer version of the app. Reload the page to get it. Until then, changes here aren’t saved.'),
  ));
}

export const TrialApp = () => <App onSignIn={() => void signIn()} />;
