import { describe, expect, it } from 'vitest';
import { NO_LINKS } from './collab';
import { createStore } from './store';
import type { NoteCard } from '../model/types';

function storeWithNote(text = 'teh quik brown fox') {
  const s = createStore(null);
  s.addCard('note');
  const id = s.getState().ui.selection[0];
  s.setNoteText(id, text);
  return { s, id, boardId: s.getState().boards.open };
}

const noteText = (s: ReturnType<typeof createStore>, id: string) =>
  (s.getState().board.cards[id] as NoteCard | undefined)?.text;

describe('Tidy with AI store actions', () => {
  it('Keep applies tidied text as ONE undoable change that does not merge with earlier typing', () => {
    const { s, id, boardId } = storeWithNote('teh quik brown fox');

    const result = s.applyTidiedNote(boardId, id, 'teh quik brown fox', 'The quick brown fox.');
    expect(result).toBe('applied');
    expect(noteText(s, id)).toBe('The quick brown fox.');

    // One Ctrl+Z restores the exact pre-tidy text (not an empty note or an earlier step).
    s.undo();
    expect(noteText(s, id)).toBe('teh quik brown fox');

    // One Ctrl+Y redoes it.
    s.redo();
    expect(noteText(s, id)).toBe('The quick brown fox.');
  });

  it('Keep refuses and applies nothing if the note text changed meanwhile', () => {
    const { s, id, boardId } = storeWithNote('old draft');
    s.setNoteText(id, 'edited on another device');

    const before = s.getState().board;
    const result = s.applyTidiedNote(boardId, id, 'old draft', 'Old draft.');
    expect(result).toBe('changed');
    expect(s.getState().board).toBe(before);
    expect(noteText(s, id)).toBe('edited on another device');
  });

  it('Keep refuses and applies nothing if the note was deleted meanwhile', () => {
    const { s, id, boardId } = storeWithNote('old draft');
    s.deleteCard(id);

    const before = s.getState().board;
    const result = s.applyTidiedNote(boardId, id, 'old draft', 'Old draft.');
    expect(result).toBe('changed');
    expect(s.getState().board).toBe(before);
  });

  it('Keep refuses if the board switched meanwhile', () => {
    const { s, id, boardId } = storeWithNote('old draft');
    s.newBoard();

    const result = s.applyTidiedNote(boardId, id, 'old draft', 'Old draft.');
    expect(result).toBe('changed');
    s.openBoard(boardId);
    expect(noteText(s, id)).toBe('old draft');
  });

  it('openTidyNote opens for an eligible board note and refuses checklists, shared-with-me and view-only boards', () => {
    const { s, id, boardId } = storeWithNote('messy');
    s.openTidyNote(id);
    expect(s.getState().ui.tidyNote).toEqual({ boardId, cardId: id });

    s.closeTidyNote();
    expect(s.getState().ui.tidyNote).toBeNull();

    // Checklist card: refused
    s.addCard('todo');
    const todoId = s.getState().ui.selection[0];
    s.openTidyNote(todoId);
    expect(s.getState().ui.tidyNote).toBeNull();

    // Board shared with this person (owner: false): refused
    s.setShares(
      [{ id: 'sh1', root: boardId, boards: [boardId], owner: false, ownerUid: 'other', people: [], links: NO_LINKS, role: 'edit' }],
      true,
    );
    s.openTidyNote(id);
    expect(s.getState().ui.tidyNote).toBeNull();

    // Board this person shared (owner: true): allowed
    s.setShares(
      [{ id: 'sh1', root: boardId, boards: [boardId], owner: true, ownerUid: 'me', people: [], links: NO_LINKS, role: 'edit' }],
      true,
    );
    s.openTidyNote(id);
    expect(s.getState().ui.tidyNote).toEqual({ boardId, cardId: id });
  });

  it('canTidy and openTidyNote refuse on the Journal board', () => {
    const { s } = storeWithNote('home note');
    s.openJournal();
    s.openBoard(s.getState().ui.journalBoard!);
    const journalNote = Object.values(s.getState().board.cards).find((c) => c.kind === 'note')!;
    expect(s.canTidy(journalNote.id)).toBe(false);
    s.openTidyNote(journalNote.id);
    expect(s.getState().ui.tidyNote).toBeNull();
  });

  it('canTidy, openTidyNote and Keep refuse while an old version is being previewed', () => {
    const { s, id, boardId } = storeWithNote('teh note');
    expect(s.canTidy(id)).toBe(true);
    s.previewVersion({ id: 'v', at: 0 } as never, s.getState().board);
    expect(s.canTidy(id)).toBe(false);
    s.openTidyNote(id);
    expect(s.getState().ui.tidyNote).toBeNull();
    expect(s.applyTidiedNote(boardId, id, 'teh note', 'The note.')).toBe('changed');
    s.endPreview();
    expect(noteText(s, id)).toBe('teh note');
  });

  it('an open Tidy dialog is closed by switching board and by previewing an old version', () => {
    const { s, id } = storeWithNote('teh note');
    const home = s.getState().boards.open;
    s.openTidyNote(id);
    expect(s.getState().ui.tidyNote).not.toBeNull();
    s.newBoard();
    expect(s.getState().ui.tidyNote).toBeNull();

    s.openBoard(home);
    s.openTidyNote(id);
    expect(s.getState().ui.tidyNote).not.toBeNull();
    s.previewVersion({ id: 'v', at: 0 } as never, s.getState().board);
    expect(s.getState().ui.tidyNote).toBeNull();
  });
});
