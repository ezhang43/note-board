import { backupFileName } from './exportText';

// Automatic backup to a folder (owner request, 2027-01-02): every board kept in one file a day, in a
// folder the person picked on their computer. Each file is an ordinary backup (Restore from backup reads it).

/** A change is in the folder at most this long after it was made (sooner when the page is hidden). */
export const BACKUP_GAP_MS = 60_000;

/** "BusyAnts - Automatic backup - 2027-01-02.json"; a second file that day ends " (2)", and so on. */
export function folderFileName(day: Date, n = 1): string {
  const name = backupFileName('Automatic backup', day, 'json');
  return n < 2 ? name : name.replace(/\.json$/, ` (${n}).json`);
}

/** Whether `file` (a name folderFileName gave) is one of `day`'s. */
export const isFileOf = (file: string, day: Date): boolean => file.startsWith(folderFileName(day).replace(/\.json$/, ''));

/** Shown while the browser wants the person's OK again before BusyAnts may save in the folder (with an Allow button). */
export const BACKUP_PAUSED = 'Automatic backup is paused. Press Allow, and pick “Allow on every visit” if your browser offers it.';

/** What to say about a failed backup into folder `folder`, from the browser's error. */
export function backupError(name: string, folder: string): string {
  if (name === 'NotFoundError') return `The folder “${folder}” can’t be found. It may have been moved, renamed or deleted: choose it again.`;
  if (name === 'QuotaExceededError') return 'There isn’t enough space left on the disk.';
  return `BusyAnts couldn’t save in “${folder}”. Another app may be using the file, or the folder may be read-only.`;
}
