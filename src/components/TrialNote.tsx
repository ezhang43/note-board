import { useAppState } from '../store/appStore';
import { deviceStorage } from '../store/env';
import { useNotice } from '../sync/collabSession';

/**
 * On a board tried before signing in (?try): a note under the toolbar saying where the board is kept, with the way to
 * keep it. It stays once there is something on the board (an empty one has nothing to keep, and the templates in its
 * place), and waits while another note, or an old version, shows where it would.
 */
export function TrialNote({ onSignIn }: { onSignIn: () => void }) {
  const notice = useNotice();
  const previewing = useAppState((s) => s.ui.preview !== null);
  const empty = useAppState((s) => s.board.order.length === 0);
  if (notice || previewing || empty) return null;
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
