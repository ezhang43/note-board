import { useEffect, useState } from 'react';
import { parseJoin } from '../model/sharing';
import { BOARD_KEY } from '../model/persist';
import { NOT_NOW_KEY, TRIAL, trialKept } from '../model/trialKey';
import type { SessionStatus } from '../sync/session';

interface Props {
  status: Exclude<SessionStatus, 'ready'>;
  error: string;
  /** The person just deleted their account (job #63). */
  deleted?: boolean;
  onSignIn: () => void;
  /** Left out where nobody is signed in (a board to try that couldn't be loaded). */
  onSignOut?: () => void;
}

/** Google's own "G", unmodified (Google's Sign in with Google branding guidelines). */
function GoogleG() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Whether to say a tried board can be kept: only when signing in will ask about it. Read in a chunk of its own, as the screen carries no board code. */
function usePromise(tried: boolean): boolean {
  const [promise, setPromise] = useState(false);
  useEffect(() => {
    if (!tried) return;
    let on = true;
    import('../model/trial')
      .then(({ promisesTrial }) => on && setPromise(promisesTrial(localStorage.getItem(TRIAL + BOARD_KEY), localStorage.getItem(NOT_NOW_KEY))))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [tried]);
  return promise;
}

/** Shown instead of the board until an account is signed in and its board has loaded. */
export function SignInScreen({ status, error, deleted = false, onSignIn, onSignOut }: Props) {
  const base = import.meta.env.BASE_URL;
  const joining = typeof location !== 'undefined' && !!parseJoin(location.search);
  const copying = typeof location !== 'undefined' && /[?&]copy=[A-Za-z0-9_-]{16,64}(?:&|$)/.test(location.search);
  // A board tried in this browser before signing in (?try); a share or copy link is for another board, so it isn't mentioned there.
  const tried = trialKept(() => localStorage);
  const promise = usePromise(tried);
  return (
    <main className="sign-in">
      <div className="sign-in-panel">
        <img className="sign-in-logo" src={`${base}busyants-icon.svg`} alt="" width={56} height={56} />
        <h1 className="sign-in-title">BusyAnts</h1>
        {status === 'signed-out' && <p className="sign-in-pitch">Plan your week, trip or project on one calm board.</p>}
        {(status === 'checking' || status === 'loading') && <p className="sign-in-text">Opening your board…</p>}
        {status === 'signed-out' && (
          <>
            {deleted && (
              <p className="sign-in-deleted" role="status">
                Your account and data were deleted.
              </p>
            )}
            {/* Opened from a share link (owner request: editing together); it is joined after signing in. */}
            {joining && <p className="sign-in-text">Sign in to open the board shared with you.</p>}
            {copying && <p className="sign-in-text">Sign in to copy this public board into your BusyAnts.</p>}
            {promise && !joining && !copying && <p className="sign-in-text">Sign in to keep the board you tried.</p>}
            {/* Shared from another app on a phone (model/launch.ts); added after signing in. */}
            {typeof location !== 'undefined' && /[?&]share-(?:title|text|url)=[^&]/.test(location.search) && <p className="sign-in-text">Sign in to add what you shared.</p>}
            <button type="button" className="google-button" onClick={onSignIn}>
              <GoogleG />
              <span>Sign in with Google</span>
            </button>
            <p className="sign-in-note">Your board is saved online with your Google account so it opens on all your devices. Only you can see it.</p>
            {!joining && !copying && (
              <a className="sign-in-try" href={`${base}?try`}>
                {tried ? 'Back to the board you tried' : 'Try it without signing in'}
              </a>
            )}
            {error && (
              <p className="sign-in-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
        {status === 'no-access' && (
          <>
            <p className="sign-in-text">This Google account can’t open a board. Sign out and sign in with another Google account.</p>
            <button type="button" className="tb-button" onClick={onSignOut}>
              Sign out
            </button>
          </>
        )}
        {status === 'error' && (
          <>
            <p className="sign-in-text">Your board couldn’t be loaded. Check your connection and try again.</p>
            <button type="button" className="tb-button" onClick={() => location.reload()}>
              Try again
            </button>
            {onSignOut && (
              <button type="button" className="tb-button" onClick={onSignOut}>
                Sign out
              </button>
            )}
          </>
        )}
        <nav className="sign-in-links" aria-label="About BusyAnts">
          <a href={`${base}about/`}>About</a>
          <a href={`${base}privacy/`}>Privacy</a>
          <a href={`${base}terms/`}>Terms</a>
        </nav>
      </div>
    </main>
  );
}
