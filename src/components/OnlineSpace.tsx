import { useState } from 'react';
import { appStore } from '../store/appStore';
import { ALMOST_FULL, NEARLY_FULL, ownSpaceUsed } from '../store/onlineSpace';

/**
 * How much of the person's online space their boards take, at the top of the File menu (owner OK, 2027-01-02).
 * Measured as the menu opens; nothing where boards aren't saved online, or while shared boards are still loading.
 */
export function OnlineSpace() {
  const [used] = useState(() => ownSpaceUsed(appStore));
  if (used === null) return null;
  const percent = Math.floor(used * 100);
  return (
    <div className="online-space" role="group" aria-label="Online space" title="All your own boards and Trash together. Boards you share don’t count: each has its own space.">
      <div className="online-space-head">
        <span>Online space</span>
        <span>{used > 1 ? 'Over the limit' : percent < 1 ? 'Less than 1% used' : `${percent}% used`}</span>
      </div>
      <div className={`online-space-track${used >= ALMOST_FULL ? ' almost-full' : ''}`} aria-hidden="true">
        <div style={{ width: `${Math.min(100, Math.max(1, percent))}%` }} />
      </div>
      {used >= NEARLY_FULL && <p>Deleting boards or long notes makes room. Boards in Trash still count.</p>}
    </div>
  );
}
