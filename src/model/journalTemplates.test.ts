import { describe, expect, it } from 'vitest';
import { createBoard } from './board';
import { createCard } from './cards';
import { generalNotes, hiddenJournal, journalEntries, journalSpot, journalTemplates, renameTemplate, templateText, todaysNote } from './journal';
import { STARTERS, insertTemplate } from './journalTemplates';
import { fromPlain, parseRich, plainOf, type Rich } from './richText';
import type { Board, NoteCard } from './types';
import type { Workspace } from './workspace';

const note = (id: string, text: string, more: Partial<NoteCard> = {}) => ({ ...createCard('note', id), text, ...more }) as NoteCard;
const board = (...cards: NoteCard[]): Board => ({ ...createBoard(), name: 'Journal', cards: Object.fromEntries(cards.map((c) => [c.id, c])), order: cards.map((c) => c.id) });
const plain = (rich: Rich) => plainOf(rich);

describe('journalTemplates: the person’s own templates, notes on the Journal board named by their first line', () => {
  it('lists them by name, and nothing else on the board', () => {
    const b = board(note('a', `${templateText('Weekly look')}x`), note('b', templateText('meeting')), note('d', 'Sun 18 Oct 2026\n\nJournal template: no'), note('g', 'Ideas\n\n', { general: 1 }), note('n', 'Journal templates are nice'));
    expect(journalTemplates(b)).toEqual([{ id: 'b', name: 'meeting' }, { id: 'a', name: 'Weekly look' }]);
  });
  it('a general note stays a general note, whatever it is named', () => {
    expect(journalTemplates(board(note('g', templateText('mine'), { general: 1 })))).toEqual([]);
    expect(journalTemplates(board(note('g', templateText('mine'))), ['g'])).toEqual([]);
  });
  it('is never a day, today’s note or a general note, and does not put the Journal board in the Boards menu', () => {
    const b = board(note('d', 'Sun 18 Oct 2026\n\nsun'), note('t', templateText('Weekly look')));
    expect(journalEntries(b).map((e) => e.id)).toEqual(['d']);
    expect(generalNotes(b)).toEqual([]);
    expect(todaysNote(b, 'Mon 19 Oct 2026')).toBeNull();
    const ws = { home: 'h', boards: { h: createBoard(), j: b } } as unknown as Workspace;
    expect(hiddenJournal(ws, [])).toBe('j');
  });
  it('does not shift where the next day’s note goes, wherever it is', () => {
    const day = note('d', 'Sun 18 Oct 2026\n\n', { x: 400, y: 400 });
    const at = journalSpot(board(day), () => 100, { x: 0, y: 0 });
    expect(journalSpot(board(day, note('t', templateText('t'), { x: -900, y: -900 })), () => 100, { x: 0, y: 0 })).toEqual(at);
  });
});

describe('renameTemplate', () => {
  const b = board(note('t', `${templateText('Old')}• one`, { rich: [{ type: 'bullet', runs: [{ text: 'one' }] }] }), note('d', 'Sun 18 Oct 2026\n\nsun'));
  it('changes the name only, on one line and trimmed', () => {
    const next = renameTemplate(b, 't', '  New \n name ');
    expect((next.cards.t as NoteCard).text).toBe(`${templateText('New name')}• one`);
    expect((next.cards.t as NoteCard).rich).toBe((b.cards.t as NoteCard).rich);
  });
  it('an empty name is “Untitled template”; the same name, a day or an unknown note changes nothing', () => {
    expect((renameTemplate(b, 't', ' ').cards.t as NoteCard).text).toBe(`${templateText('Untitled template')}• one`);
    expect(renameTemplate(b, 't', 'Old')).toBe(b);
    expect(renameTemplate(b, 'd', 'x')).toBe(b);
    expect(renameTemplate(b, 'zz', 'x')).toBe(b);
  });
});

describe('the two templates that come with the app', () => {
  it('are a morning check-in and a weekly review, in the saved format, with room to write under each heading', () => {
    expect(STARTERS.map((t) => t.name)).toEqual(['Morning check-in', 'Weekly review']);
    for (const t of STARTERS) expect(parseRich(t.rich)).toEqual(t.rich);
  });
});

describe('insertTemplate', () => {
  const template: Rich = [{ type: 'p', runs: [{ text: 'How am I?', b: true }] }, { type: 'p', runs: [] }, { type: 'bullet', runs: [{ text: 'x' }] }];
  it('fills an empty page, with the place to start writing: its first empty line', () => {
    const got = insertTemplate(fromPlain(''), template);
    expect(got.rich).toEqual(template);
    expect(got.at).toEqual({ b: 1, o: 0 });
  });
  it('goes under what is written, which stays as it is, after one empty line', () => {
    const was: Rich = [{ type: 'h1', runs: [{ text: 'Hello', i: true }] }];
    const got = insertTemplate(was, template);
    expect(got.rich[0]).toBe(was[0]);
    expect(plain(got.rich)).toBe('Hello\n\nHow am I?\n\n• x');
    expect(got.at).toEqual({ b: 3, o: 0 });
    expect(plain(insertTemplate(fromPlain('Hello\n'), template).rich)).toBe('Hello\n\nHow am I?\n\n• x');
  });
  it('one with nothing written in it changes nothing', () => {
    const was = fromPlain('Hello');
    expect(insertTemplate(was, fromPlain('')).rich).toBe(was);
  });
  it('with no empty line in it, writing starts at its end', () => {
    expect(insertTemplate(fromPlain(''), fromPlain('a\nbc')).at).toEqual({ b: 1, o: 2 });
  });
});
