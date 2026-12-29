import { appStore, useAppState } from '../store/appStore';
import { collab } from '../sync/collabSession';
import { JournalIcon } from './icons';

/**
 * The Journal button (owner request, 2026-10-18): opens the Journal side panel with today's dated
 * note ready to type in, or closes it. By the zoom control, or an icon at the right of the phone's top bar (`topBar`).
 */
export function JournalButton({ topBar = false }: { topBar?: boolean }) {
  const open = useAppState((s) => s.ui.sidePanel === 'journal');
  return (
    <button
      type="button"
      className={topBar ? 'tb-button quiet icon-only phone-top-button' : 'help-button dock-tool'}
      aria-label="Journal"
      title={topBar ? 'Journal' : 'Open today’s journal note'}
      aria-pressed={open}
      onClick={() => {
        if (appStore.openJournal() === 'loading') collab.setNotice('Your shared boards are still loading. Try again in a moment.');
      }}
    >
      <JournalIcon />
      {!topBar && 'Journal'}
    </button>
  );
}
