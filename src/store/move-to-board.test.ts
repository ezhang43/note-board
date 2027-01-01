import { describe, expect, it } from 'vitest';
import { spoken } from './announce';
import { NO_LINKS, type Role } from './collab';
import type { Board, NoteCard } from '../model/types';
import { BOARD_KEY } from '../model/persist';
import { serializeWorkspace } from '../model/workspace';
import { createStore, type ShareInfo } from './store';

// Moving cards and containers to another board (owner request, 2027-01-02: roadmap #21), from the Arrange menu or by
// dropping them on a board card. It must never lose a card, whichever board is undone, in any order.

const share = (id: string, role?: Role): ShareInfo => ({ id: 's1', root: id, boards: [id], owner: false, ownerUid: 'sam', people: [], links: NO_LINKS, ...(role ? { role } : {}) });

/** A store on Home with a note ("hello"), a sub-board "Trip" (its card on Home) and a board on its own, "Work". */
function setup() {
  const s = createStore(null, (fn) => fn());
  s.setViewportSize({ width: 1200, height: 800 });
  const home = s.getState().boards.home;
  s.renameBoard('Home');
  const trip = s.addBoardCard();
  const tripCard = s.getState().ui.selection[0];
  s.openBoard(trip);
  s.renameBoard('Trip');
  const work = s.newBoard();
  s.renameBoard('Work');
  s.openBoard(home);
  const addNote = (text: string) => {
    s.clearSelection();
    s.addCard('note');
    const id = s.getState().ui.selection[0];
    s.setNoteText(id, text);
    return id;
  };
  const note = addNote('hello');
  const board = (id: string): Board => s.workspace().boards[id];
  /** The notes' words on a board, sorted. */
  const words = (id: string) => Object.values(board(id).cards).flatMap((c) => (c.kind === 'note' ? [c.text] : [])).sort();
  /** Every card is in exactly one place on its board. */
  const sound = () => {
    for (const b of Object.values(s.workspace().boards)) {
      const placed = [...b.order.filter((id) => b.cards[id]), ...Object.values(b.columns).flatMap((c) => c.cardIds)].sort();
      expect(placed).toEqual(Object.keys(b.cards).sort());
      expect(new Set(b.order).size).toBe(b.order.length);
    }
  };
  return { s, home, trip, tripCard, work, note, addNote, board, words, sound };
}

describe('moving a card to another board', () => {
  it('takes it off this board and puts it on that one, says so with Undo, and stays on this board', () => {
    const { s, home, trip, note, board, words, sound } = setup();
    expect(s.moveToBoard([note], trip)).toBe(true);
    expect(words(home)).toEqual([]);
    expect(words(trip)).toEqual(['hello']);
    expect(board(trip).cards[note]).toMatchObject({ text: 'hello', x: 40, y: 40 });
    expect(s.getState().boards.open).toBe(home);
    expect(s.getState().ui.selection).toEqual([]);
    expect(s.undoToast()?.text).toBe('Moved 1 card to “Trip”');
    expect(spoken()).toBe('Moved 1 card to “Trip”');
    sound();
  });

  it('counts containers and the cards in them', () => {
    const { s, trip, note, board } = setup();
    s.clearSelection();
    s.addColumn();
    const col = s.getState().ui.selection[0];
    s.addCardToColumn(col, 'note');
    s.moveToBoard([col, note], trip);
    expect(s.undoToast()?.text).toBe('Moved 1 container and 2 cards to “Trip”');
    expect(board(trip).columns[col].cardIds).toHaveLength(1);
  });

  it('is one undo step: Undo puts the card back where it was and takes it off the other board; Redo moves it again', () => {
    const { s, home, trip, note, board, words, sound } = setup();
    const was = board(home);
    s.moveToBoard([note], trip);
    s.undoDelete();
    expect(board(home)).toEqual(was);
    expect(words(trip)).toEqual([]);
    sound();
    s.redo();
    expect(words(home)).toEqual([]);
    expect(words(trip)).toEqual(['hello']);
    sound();
    s.undo();
    s.undo(); // the typing before the move
    s.redo();
    expect(words(home)).toEqual(['hello']);
    expect(words(trip)).toEqual([]);
    s.redo();
    expect(words(trip)).toEqual(['hello']);
    sound();
  });

  it('leaves a later change on this board undone first', () => {
    const { s, home, trip, note, addNote, words } = setup();
    s.moveToBoard([note], trip);
    addNote('later');
    s.undo();
    s.undo();
    expect(words(trip)).toEqual(['hello']);
    s.undo();
    expect(words(home)).toEqual(['hello']);
    expect(words(trip)).toEqual([]);
  });

  it('Ctrl+Z on the other board never takes the card away: it undoes only that board\'s own changes', () => {
    const { s, home, trip, note, addNote, words, sound } = setup();
    s.openBoard(trip);
    addNote('there before');
    s.openBoard(home);
    s.moveToBoard([note], trip);
    s.openBoard(trip);
    for (let i = 0; i < 5; i++) s.undo();
    expect(words(trip)).toEqual(['hello']);
    sound();
    for (let i = 0; i < 5; i++) s.redo();
    expect(words(trip)).toEqual(['hello', 'there before']);
    expect(words(home)).toEqual([]);
    sound();
  });

  it('a card changed on the other board since stays there when the move is undone, so nothing typed is lost', () => {
    const { s, home, trip, note, words, sound } = setup();
    s.moveToBoard([note], trip);
    s.openBoard(trip);
    s.setNoteText(note, 'hello, packed');
    s.openBoard(home);
    s.undo();
    expect(words(home)).toEqual(['hello']);
    expect(words(trip)).toEqual(['hello, packed']);
    s.redo();
    expect(words(home)).toEqual([]);
    expect(words(trip)).toEqual(['hello', 'hello, packed']);
    sound();
  });

  it('there and back again: Undo on the board it came back from takes that move back too', () => {
    const { s, home, trip, note, words, sound } = setup();
    s.moveToBoard([note], trip);
    s.openBoard(trip);
    s.setNoteText(note, 'changed there');
    s.moveToBoard([note], home);
    expect([words(home), words(trip)]).toEqual([['changed there'], []]);
    s.undo();
    expect([words(home), words(trip)]).toEqual([[], ['changed there']]);
    s.redo();
    expect([words(home), words(trip)]).toEqual([['changed there'], []]);
    // Home's own step "moved to Trip" is from before it came back: undoing it leaves the newer card.
    s.openBoard(home);
    s.undo();
    expect([words(home), words(trip)]).toEqual([['changed there'], []]);
    s.redo();
    expect([words(home), words(trip)]).toEqual([['changed there'], []]);
    sound();
  });

  it('in any order of moves, edits, undos and redos on three boards, a card is never gone and never twice on one board', () => {
    // Boards as loaded from the device, so no undo step is from before the card was made.
    const made = setup();
    made.s.addColumn();
    const col = made.s.getState().ui.selection[0];
    made.s.addCardToColumn(col, 'note');
    made.s.setNoteText(made.s.getState().ui.selection[0], 'in a container');
    const data = serializeWorkspace(made.s.workspace());
    for (let seed = 1; seed <= 60; seed++) {
      let n = seed * 7919;
      const pick = (of: number) => (n = (n * 48271) % 2147483647) % of;
      const s = createStore({ getItem: (k) => (k === BOARD_KEY ? data : null), setItem: () => {} }, (fn) => fn());
      const all = [made.home, made.trip, made.work];
      for (let i = 0; i < 60; i++) {
        const b = s.getState().board;
        const blocks = [...b.order, ...Object.values(b.columns).flatMap((c) => c.cardIds)].filter((id) => b.cards[id]?.kind !== 'board');
        const one = blocks[pick(blocks.length || 1)];
        const what = pick(8);
        if (what < 2 && one) s.moveToBoard(pick(3) ? [one] : blocks, all[pick(3)]);
        else if (what === 2 && one && b.cards[one]) s.setNoteText(one, `${seed}.${i}`);
        else if (what === 3) s.openBoard(all[pick(3)]);
        else if (what < 6) s.undo();
        else s.redo();
        const boards = Object.values(s.workspace().boards);
        for (const x of boards) {
          const placed = [...x.order.filter((id) => x.cards[id]), ...Object.values(x.columns).flatMap((c) => c.cardIds)].sort();
          expect(placed, `seed ${seed}, step ${i}`).toEqual(Object.keys(x.cards).sort());
          expect(x.order.filter((id) => x.columns[id]).sort()).toEqual(Object.keys(x.columns).sort());
        }
        expect(boards.flatMap((x) => Object.values(x.cards)).filter((c) => c.kind === 'note').length, `seed ${seed}, step ${i}`).toBeGreaterThanOrEqual(2);
        expect(boards.flatMap((x) => Object.keys(x.columns)).length, `seed ${seed}, step ${i}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('Redo changes nothing once the other board is gone', () => {
    const { s, home, trip, work, note, words } = setup();
    s.moveToBoard([note], work);
    s.undo();
    s.deleteBoard(work);
    s.redo();
    expect(words(home)).toEqual(['hello']);
    expect(words(trip)).toEqual([]);
  });

  it('Undo still brings it back when the other board is gone', () => {
    const { s, home, work, note, words } = setup();
    s.moveToBoard([note], work);
    s.deleteBoard(work);
    s.undo();
    expect(words(home)).toEqual(['hello']);
  });
});

describe('which boards a card can go to', () => {
  const ids = (s: ReturnType<typeof setup>['s'], sel: string[]) => s.moveTargets(sel).filter((t) => t.takes).map((t) => t.id);

  it('lists the boards in the Boards menu order, this one marked as not a choice', () => {
    const { s, home, trip, work, note } = setup();
    expect(s.moveTargets([note])).toEqual([
      { id: home, depth: 0, takes: false },
      { id: trip, depth: 1, takes: true },
      { id: work, depth: 0, takes: true },
    ]);
  });

  it('not a board card into the board it opens, nor into a board inside that one', () => {
    const { s, trip, tripCard, work } = setup();
    s.openBoard(trip);
    const inner = s.addBoardCard();
    s.openBoard(s.getState().boards.home);
    expect(ids(s, [tripCard])).toEqual([work]);
    expect(s.moveToBoard([tripCard], inner)).toBe(false);
    expect(s.moveToBoard([tripCard], trip)).toBe(false);
    expect(s.moveToBoard([tripCard], work)).toBe(true);
  });

  it('not a board this person may only view or comment on, nor one whose role isn\'t known yet; one they can edit is fine', () => {
    for (const [role, ok] of [['view', false], ['comment', false], [undefined, false], ['edit', true]] as const) {
      const { s, trip, work, note, words } = setup();
      s.setShares([share(work, role)], true);
      expect(ids(s, [note])).toEqual(ok ? [trip, work] : [trip]);
      expect(s.moveToBoard([note], work)).toBe(ok);
      expect(words(work)).toEqual(ok ? ['hello'] : []);
    }
  });

  it('none until it is known which boards are shared, off a read-only board, or while an old version is shown', () => {
    const { s, home, trip, note, words } = setup();
    s.setShares([], false);
    expect(ids(s, [note])).toEqual([]);
    expect(s.moveToBoard([note], trip)).toBe(false);
    s.setShares([share(home, 'view')], true);
    expect(s.moveToBoard([note], trip)).toBe(false);
    s.setShares([], true);
    s.previewVersion({ id: 'v' } as never, s.getState().board);
    expect(s.moveToBoard([note], trip)).toBe(false);
    expect(words(home)).toEqual(['hello']);
    expect(words(trip)).toEqual([]);
  });

  it('not the hidden Journal board', () => {
    const { s, note, trip, work } = setup();
    s.openJournal();
    expect(ids(s, [note])).toEqual([trip, work]);
  });
});

describe('the Move to board dialog', () => {
  it('opens for the selected blocks only, and closes when another board opens', () => {
    const { s, trip, note } = setup();
    s.clearSelection();
    s.openMove();
    expect(s.getState().ui.moveOpen).toBe(false);
    s.select(note);
    s.openMove();
    expect(s.getState().ui.moveOpen).toBe(true);
    s.openBoard(trip);
    expect(s.getState().ui.moveOpen).toBe(false);
  });
});

describe('dropping a card on a board card', () => {
  const at = (s: ReturnType<typeof setup>['s'], id: string) => s.getState().board.cards[id];

  it('outlines the board card, pushes nothing aside, and moves the card into that board when let go', () => {
    const { s, home, tripCard, trip, note, words } = setup();
    s.startDrag('card', note, at(s, note).x, at(s, note).y);
    s.moveDrag(at(s, tripCard).x, at(s, tripCard).y, null, null, tripCard);
    expect(s.getState().ui.drag).toMatchObject({ intoBoard: tripCard, land: null, bumped: {}, guides: [] });
    s.dropDrag(null);
    expect(s.getState().ui.drag).toBeNull();
    expect(words(home)).toEqual([]);
    expect(words(trip)).toEqual(['hello']);
    s.undo();
    expect(words(home)).toEqual(['hello']);
    expect(words(trip)).toEqual([]);
  });

  it('takes every selected block that is dragged along', () => {
    const { s, tripCard, trip, note, addNote, words } = setup();
    const two = addNote('two');
    s.select(note);
    s.pressBlock(two, true);
    s.startDrag('card', two, at(s, two).x, at(s, two).y);
    s.moveDrag(0, 0, null, null, tripCard);
    s.dropDrag(null);
    expect(words(trip)).toEqual(['hello', 'two']);
  });

  it('moves it as usual where that board can\'t take it, or once the pointer has left the board card', () => {
    const { s, home, tripCard, trip, work, note, words } = setup();
    s.setShares([share(trip, 'view')], true);
    s.startDrag('card', note, 0, 0);
    s.moveDrag(0, 0, null, null, tripCard);
    expect(s.getState().ui.drag!.intoBoard).toBeNull();
    s.cancelDrag();
    s.setShares([], true);
    s.startDrag('card', note, 0, 0);
    s.moveDrag(0, 0, null, null, tripCard);
    s.moveDrag(900, 900);
    expect(s.getState().ui.drag!.intoBoard).toBeNull();
    s.dropDrag(null);
    expect(words(home)).toEqual(['hello']);
    expect(words(work)).toEqual([]);
  });
});

it('a card keeps what it holds: words, color, size and time', () => {
  const { s, trip, note, board } = setup();
  s.select(note);
  s.recolourSelection('sky');
  const { x: _x, y: _y, ...was } = s.getState().board.cards[note] as NoteCard;
  s.moveToBoard([note], trip);
  expect(board(trip).cards[note]).toMatchObject(was);
});
