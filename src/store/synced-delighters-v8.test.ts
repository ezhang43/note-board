import { describe, expect, it } from 'vitest';
import { hiddenHabits } from '../model/habits';
import type { TodoCard } from '../model/types';
import { createStore } from './store';

function makeStore() {
  const s = createStore(null, (fn) => fn());
  s.setViewportSize({ width: 1000, height: 800 });
  return s;
}

describe('synced delighters v8 store actions', () => {
  it('toggles Won’t Do and edits quiet bullet notes with clean 1-step Undo', () => {
    const s = makeStore();
    s.addCard('todo');
    const cardId = s.getState().ui.selection[0];
    const itemId = (s.getState().board.cards[cardId] as TodoCard).items[0].id;
    s.setItemText(cardId, itemId, 'Book hotel');

    // Toggle Won't Do and undo.
    s.toggleWontDo(cardId, itemId);
    expect((s.getState().board.cards[cardId] as TodoCard).items[0].wontDo).toBe(true);
    expect((s.getState().board.cards[cardId] as TodoCard).items[0].done).toBe(false);
    s.undo();
    expect((s.getState().board.cards[cardId] as TodoCard).items[0].wontDo).toBeUndefined();

    // Clicking normal toggle on a Won't Do item reopens it back to open.
    s.toggleWontDo(cardId, itemId);
    s.toggleItem(cardId, itemId);
    expect((s.getState().board.cards[cardId] as TodoCard).items[0].wontDo).toBeUndefined();
    expect((s.getState().board.cards[cardId] as TodoCard).items[0].done).toBe(false);

    // Quiet note under bullet: coalesced typing commits in 1 undo step; clearing drops property.
    s.setItemNote(cardId, itemId, 'Check cancel');
    s.setItemNote(cardId, itemId, 'Check cancellation policy');
    expect((s.getState().board.cards[cardId] as TodoCard).items[0].note).toBe('Check cancellation policy');
    s.undo();
    expect((s.getState().board.cards[cardId] as TodoCard).items[0].note).toBeUndefined();
  });

  it('adds, renames, deletes camera scenes with Undo, and jumps view-only even on public boards', () => {
    const s = makeStore();
    s.panBy(-300, -150);
    const scene = s.addScene('Roadmap');
    expect(scene?.name).toBe('Roadmap');
    expect(s.getState().board.scenes).toHaveLength(1);

    s.renameScene(scene!.id, 'Q4 Roadmap');
    expect(s.getState().board.scenes?.[0].name).toBe('Q4 Roadmap');

    // Pan away, then jump back via goToScene (view-only: doesn't affect board undo!).
    s.panBy(500, 400);
    s.goToScene(s.getState().board.scenes![0]);
    expect(s.getState().view.panX).toBe(-300);
    expect(s.getState().view.panY).toBe(-150);

    // Undo reverses renameScene, not goToScene!
    s.undo();
    expect(s.getState().board.scenes?.[0].name).toBe('Roadmap');

    // Deleting the last scene removes the scenes property cleanly.
    s.deleteScene(scene!.id);
    expect(s.getState().board.scenes).toBeUndefined();

    // Public read-only view can still jump to scenes, but cannot add/delete them.
    s.undo();
    const pubBoard = s.getState().board;
    const viewer = makeStore();
    viewer.setPublicBoard(pubBoard, {});
    expect(viewer.addScene('Nope')).toBeNull();
    viewer.panBy(400, 400);
    viewer.goToScene(pubBoard.scenes![0]);
    expect(viewer.getState().view.panX).toBe(-300);
  });

  it('saves lossless lbs weigh-ins and synced weightGoal on the hidden Habits board with Undo', () => {
    const s = makeStore();
    s.toggleSidePanel('habits');
    const kg = s.saveWeight('154.6', '2026-12-30', 'lbs');
    expect(kg).not.toBeNull();
    const goal = s.setWeightGoal('145.0', '154.6', 'lbs');
    expect(goal).not.toBeNull();
    const habitsId = hiddenHabits(s.workspace(), []);
    expect(habitsId).not.toBeNull();
    expect(s.workspace().boards[habitsId!].weightGoal).toEqual(goal);

    // Undo removes the goal in one step on the Habits board.
    s.undoHabits();
    expect(s.workspace().boards[habitsId!].weightGoal).toBeUndefined();

    // Set again and clear explicitly.
    s.setWeightGoal('145.0', '154.6', 'lbs');
    // Review nit: saving an identical goal adds no extra undo step.
    const editsBefore = s.edits();
    s.setWeightGoal('145.0', '154.6', 'lbs');
    expect(s.edits()).toBe(editsBefore);

    s.clearWeightGoal();
    expect(s.workspace().boards[habitsId!].weightGoal).toBeUndefined();
  });

  it('M2 & L6: Ctrl+Enter on [Won’t do, open, ticked] completes all, and multi-list toggleWontDo updates every list', () => {
    const s = makeStore();
    s.addCard('todo');
    const c1 = s.getState().ui.selection[0];
    const i1 = (s.getState().board.cards[c1] as TodoCard).items[0].id;
    s.setItemText(c1, i1, 'Skipped');
    s.itemEnter(c1, i1, 7, 7);
    const i2 = (s.getState().board.cards[c1] as TodoCard).items[1].id;
    s.setItemText(c1, i2, 'Open');
    s.itemEnter(c1, i2, 4, 4);
    const i3 = (s.getState().board.cards[c1] as TodoCard).items[2].id;
    s.setItemText(c1, i3, 'Ticked');
    s.toggleWontDo(c1, i1);
    s.toggleItem(c1, i3);

    // Select [Won't do, open, ticked] and press Ctrl+Enter -> ticks all three (never unticks!).
    s.selectItemRange(c1, i1, i3);
    s.tickSelectedItems();
    const after = (s.getState().board.cards[c1] as TodoCard).items;
    expect(after.every((it) => it.done && !it.wontDo)).toBe(true);

    // Multi-list selection: Alt+click toggles Won't do across all selected lists.
    s.addCard('todo');
    const c2 = s.getState().ui.selection[0];
    const j1 = (s.getState().board.cards[c2] as TodoCard).items[0].id;
    s.setItemText(c2, j1, 'Other list');
    s.selectWholeList(c2);
    s.selectAllStep(); // expands from one loose list to all lists on the board
    s.toggleWontDo(c2, j1);
    expect((s.getState().board.cards[c1] as TodoCard).items.every((it) => it.wontDo)).toBe(true);
    expect((s.getState().board.cards[c2] as TodoCard).items[0].wontDo).toBe(true);
  });

  it('M7: setting a goal before any weigh-in omits startKg and defaults to latest weigh-in once entries exist', () => {
    const s = makeStore();
    s.toggleSidePanel('habits');
    const pre = s.setWeightGoal('70', '', 'kg');
    expect(pre).toEqual({ targetKg: 70 });
    s.saveWeight('80', '2026-12-28', 'kg');
    s.saveWeight('76', '2026-12-30', 'kg');
    const updated = s.setWeightGoal('70', '', 'kg');
    expect(updated).toEqual({ startKg: 76, targetKg: 70 });
  });
});
