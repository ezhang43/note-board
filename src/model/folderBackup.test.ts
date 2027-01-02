import { describe, expect, it } from 'vitest';
import { backupError, folderFileName, isFileOf } from './folderBackup';

// Automatic backup to a folder (owner request, 2027-01-02): what its files are called.

const day = new Date(2027, 0, 2, 23, 59);

describe('the backup folder’s file names', () => {
  it('has one name a day, and a number for another file that day', () => {
    expect(folderFileName(day)).toBe('BusyAnts - Automatic backup - 2027-01-02.json');
    expect(folderFileName(day, 2)).toBe('BusyAnts - Automatic backup - 2027-01-02 (2).json');
  });

  it('knows which day a file is of, numbered or not', () => {
    expect(isFileOf(folderFileName(day), day)).toBe(true);
    expect(isFileOf(folderFileName(day, 3), day)).toBe(true);
    expect(isFileOf(folderFileName(day), new Date(2027, 0, 3, 0, 1))).toBe(false);
  });

  it('says what went wrong in plain words', () => {
    expect(backupError('NotFoundError', 'Backups')).toContain('“Backups” can’t be found');
    expect(backupError('QuotaExceededError', 'Backups')).toContain('space');
    expect(backupError('InvalidStateError', 'Backups')).toContain('couldn’t save in “Backups”');
  });
});
