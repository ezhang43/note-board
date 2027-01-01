import { useEffect, useState } from 'react';
import { appStore } from '../store/appStore';
import { ALMOST_FULL, NEARLY_FULL, ownSpaceUsed, watchSpace, type SpaceNote } from '../store/onlineSpace';
import { useNotice } from '../sync/collabSession';
import { CloseIcon } from './icons';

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

/**
 * The note that the online space is nearly full, in the note banner's place. Not one of its notes: those come first (one may say
 * that versions stopped saving), and this one is back once theirs is gone.
 */
export function OnlineSpaceNote() {
  const [note, setNote] = useState<SpaceNote | null>(null);
  useEffect(() => watchSpace(appStore, setNote), []);
  const other = useNotice();
  if (!note || other) return null;
  return (
    <p className="notice-banner" role="status">
      {note.text}
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={note.close}>
        <CloseIcon />
      </button>
    </p>
  );
}
