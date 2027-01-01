import { written } from '../model/trial';
import { appStore, useAppState } from '../store/appStore';
import { deviceStorage } from '../store/env';
import { useNotice } from '../sync/collabSession';

/**
 * On a board tried before signing in (?try): a note under the toolbar saying where the board is kept, with the way to
 * keep it. It stays once there is something to keep, on this board or another (a Journal page or a habit, say), and
 * waits while another note, or an old version, shows where it would.
 */
export function TrialNote({ onSignIn }: { onSignIn: () => void }) {
  const notice = useNotice();
  const previewing = useAppState((s) => s.ui.preview !== null);
  const something = useAppState(() => written(appStore.workspace()));
  if (notice || previewing || !something) return null;
  const kept = deviceStorage() !== null;
  return (
    <div className="notice-banner trial-note">
      <span>{kept ? 'This board is only in this browser.' : 'This browser can’t save this board.'}</span>
      <button type="button" className="trial-sign-in" onClick={onSignIn}>
        {kept ? 'Sign in to keep it' : 'Sign in'}
      </button>
    </div>
  );
}
