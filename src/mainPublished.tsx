import { StrictMode } from 'react';
import { root } from './boot';
import { SignInScreen } from './components/SignInScreen';
import { trying } from './model/trialKey';

// The published site (VITE_SYNC=on, see .env.production) syncs the board to its owner's Google account and works
// offline. Its sign-in screen loads without the board's code (job 165a): PublishedApp brings that in when needed.
// With ?try in the address it is a board to try before signing in, which loads none of the sign-in or sync code.
const loaded = trying()
  ? import('./TrialApp').then(
      ({ startTrial, TrialApp }) => {
        startTrial();
        root.render(
          <StrictMode>
            <TrialApp />
          </StrictMode>,
        );
      },
      // Its code couldn't be downloaded (no connection, or the site was just updated): said, with Try again, as for an account's board.
      () => root.render(<SignInScreen status="error" error="" onSignIn={() => {}} />),
    )
  : import('./PublishedApp').then(({ PublishedApp }) =>
      root.render(
        <StrictMode>
          <PublishedApp />
        </StrictMode>,
      ),
    );
registerOfflineCache(loaded);

/** Lets the page open without internet once it has been visited online (see public/sw.js). */
function registerOfflineCache(appLoaded: Promise<unknown>) {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .then(() => Promise.all([navigator.serviceWorker.ready, appLoaded]))
    .then(([reg]) => {
      // Files this visit loaded before the offline cache was running.
      const loaded = performance.getEntriesByType('resource').map((e) => e.name);
      reg.active?.postMessage({ cache: loaded });
    })
    .catch(() => {
      // No offline copy: the site still works online.
    });
}
