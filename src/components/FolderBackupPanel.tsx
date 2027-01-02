import { useEffect, useRef, useState } from 'react';
import { dayLabel } from '../model/versions';
import { folderBackup, useFolderBackup, useFolderBackupPanel } from '../store/folderBackup';
import { useEscapeLayer } from './escapeLayer';
import { CloseIcon } from './icons';
import { useCoverBoard } from './textField';

// Automatic backup (owner request, 2027-01-02). ⋯ → File → Automatic backup… opens it: pick a folder on
// this computer, see when the boards were last saved there, or turn it off.

export function FolderBackupPanel() {
  return useFolderBackupPanel() ? <Panel /> : null;
}

const timeOf = (at: number) => `${dayLabel(at, Date.now())} at ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;

function Panel() {
  const { folder, status, at, why } = useFolderBackup();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [justNow, setJustNow] = useState(false);
  const close = folderBackup.close;
  const backdrop = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  useCoverBoard(backdrop);
  // Focus starts on the main button, and goes back to it once what was pressed is done (a button is off meanwhile, which drops focus).
  useEffect(() => {
    if (!busy) main.current?.focus();
  }, [busy]);
  useEscapeLayer(
    true,
    () => {
      close();
      return true;
    },
    'modal',
  );

  const run = (action: () => Promise<void>) => async () => {
    setBusy(true);
    setError('');
    setJustNow(false);
    const before = folderBackup.get().at;
    try {
      await action();
      setJustNow(folderBackup.get().at !== before);
    } catch (e) {
      console.warn('Automatic backup', e);
      setError('That didn’t work. Try again.');
    }
    setBusy(false);
  };
  const choose = run(folderBackup.choose);

  return (
    <div ref={backdrop} className="shortcuts-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <section className="shortcuts-panel delete-account" role="dialog" aria-modal="true" aria-label="Automatic backup">
        <header className="shortcuts-header">
          <h2>Automatic backup</h2>
          <button type="button" className="icon-button" aria-label="Close" title="Close (Escape)" onClick={close}>
            <CloseIcon />
          </button>
        </header>
        {folder === null ? (
          <p>Pick a folder on this computer and BusyAnts keeps a copy of every board in it, by itself, while BusyAnts is open.</p>
        ) : (
          <div role="status">
            <p>
              {status === 'paused' ? 'Paused for the folder ' : 'Saving to the folder '}
              <strong>“{folder}”</strong>.
            </p>
            <p>Last backup: {at === null ? 'none yet' : justNow ? 'just now' : timeOf(at)}</p>
          </div>
        )}
        {status === 'paused' && <p>Your browser needs your OK before BusyAnts can save there again. Pick “Allow on every visit” if it offers that, and it won’t ask next time.</p>}
        {(error || status === 'failed') && (
          <p className="sign-in-error" role="alert">
            {error || why}
          </p>
        )}
        <p className="delete-account-note">
          You get one file a day, updated about a minute after each change. Earlier days are kept, and BusyAnts never deletes a file. To bring one back: ⋯ › File › Restore from backup.
        </p>
        <p className="delete-account-note">
          {folder === null && 'Use a folder of its own, such as “BusyAnts backups” in Documents (browsers often refuse Documents itself). '}
          Anyone who can open the folder can read your boards.
        </p>
        <div className="confirm-actions">
          {folder === null ? (
            <>
              <button type="button" className="confirm-cancel" onClick={close}>
                Cancel
              </button>
              <button ref={main} type="button" className="confirm-send" disabled={busy} onClick={choose}>
                Choose folder…
              </button>
            </>
          ) : (
            <>
              <button type="button" className="confirm-cancel" disabled={busy} onClick={run(folderBackup.turnOff)}>
                Turn off
              </button>
              <button type="button" className="confirm-cancel" disabled={busy} onClick={choose}>
                Change folder…
              </button>
              <button ref={main} type="button" className="confirm-send" disabled={busy} onClick={run(status === 'paused' ? folderBackup.allow : folderBackup.backUpNow)}>
                {status === 'paused' ? 'Allow' : 'Back up now'}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
