import { allLocked } from '../model/lock';
import { appStore, useAppState } from '../store/appStore';
import { LockIcon } from './icons';

/** Lock in place / Unlock (owner request 2027-01-02), in the Arrange menu and a phone's ⋯. Faded with nothing selected. */
export function LockButton() {
  const any = useAppState((s) => s.ui.selection.length > 0);
  const locked = useAppState((s) => allLocked(s.board, s.ui.selection));
  return (
    <button
      type="button"
      className="tb-button faded-colour quiet"
      title={!any ? 'Select a card or container first' : locked ? 'Let the selected cards and containers be moved again' : 'Keep the selected cards and containers where they are'}
      aria-disabled={any ? undefined : true}
      onClick={() => any && appStore.toggleLock()}
    >
      <LockIcon open={locked} />
      {locked ? 'Unlock' : 'Lock in place'}
    </button>
  );
}

/** The padlock a locked block shows where its resize handle was; pressing it unlocks. */
export function Padlock({ id, name }: { id: string; name: 'card' | 'container' }) {
  return <button type="button" className="lock-chip ci ci-lock" aria-label={`Unlock ${name}`} title="Locked in place. Click to unlock." onClick={() => appStore.unlock(id)} />;
}
