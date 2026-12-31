import * as B from '../../model/board';
import { createCard, newId } from '../../model/cards';
import { CARD_W, NEW_BLOCK_H } from '../../model/constants';
import { dayKey } from '../../model/completed';
import { HABITS_NAME, WEIGHT_TITLE, isWeightDay, parseKg, parseLbs, weightCard, weightEntries, weightHolder, withWeight, withoutWeight } from '../../model/habits';
import type { WeightUnit } from '../../model/weightTrend';
import { spotForNewBlock } from '../../model/layout';
import type { TodoCard, WeightGoal } from '../../model/types';
import type { StoreContext } from '../core';

// Weight (owner request, 2026-10-21; Wave 2 #07b): the Weight card and synced weightGoal on the
// Habits board. Saving, removing, and setting/clearing a goal are 1-step undoable on the Habits board.

export function weightActions(ctx: StoreContext, habitsBoard: () => string | null) {
  const ensureHabitsBoard = (): string => {
    const existing = habitsBoard();
    if (existing) return existing;
    const made = newId('b');
    ctx.setOthers((o) => ({ ...o, [made]: { ...B.createBoard(), name: HABITS_NAME } }));
    return made;
  };
  const parseInUnit = (text: string, unit: WeightUnit) => (unit === 'lbs' ? parseLbs(text) : parseKg(text));

  return {
    /**
     * A weight, typed in `unit` ('kg' or 'lbs'): kept for `day` (today or an earlier day; replacing that day's), as one
     * change on the Habits board's undo. Returns the canonical weight kept in kg, or null for an invalid entry/day.
     */
    saveWeight(text: string, day: string, unit: WeightUnit = 'kg', exactKg?: number | null): number | null {
      const kg = exactKg != null ? exactKg : parseInUnit(text, unit);
      if (kg === null || !isWeightDay(day, dayKey(new Date())) || ctx.state.ui.sidePanel !== 'habits') return null;
      const id = ensureHabitsBoard();
      ctx.commitTo(id, (b) => {
        const card = weightCard(b) ?? weightHolder(b);
        if (card) return B.updateCard(b, card.id, (c) => withWeight(c as TodoCard, day, kg));
        const fresh = withWeight({ ...(createCard('todo') as TodoCard), title: WEIGHT_TITLE }, day, kg);
        // Placed with guessed heights (the board isn't drawn), and tidied if that board is ever opened.
        return B.addCard(b, fresh, { type: 'loose', ...spotForNewBlock(b, CARD_W, NEW_BLOCK_H.todo, { x: 0, y: 0 }, () => undefined) });
      });
      return kg;
    },
    /**
     * Remove one day's weight, as one change on the Habits board's undo; the last one takes the Weight
     * card with it, unless something else was typed on it (review 137-A L4).
     */
    removeWeight(day: string) {
      const id = habitsBoard();
      if (!id) return;
      ctx.commitTo(id, (b) => {
        const card = weightCard(b);
        if (!card || !weightEntries(card).some((e) => e.day === day)) return b;
        const left = withoutWeight(card, day);
        const empty = !weightEntries(left).length && left.items.every((i) => !i.text.trim() && !i.children.length);
        return empty ? B.deleteBlocks(b, [card.id]) : B.updateCard(b, card.id, () => left);
      });
    },
    /**
     * Saves a synced weight goal on the Habits board (1-step Undo). `startText` defaults to the
     * latest logged weight; if no weigh-ins exist yet and `startText` is left blank, `startKg` is
     * omitted so progress anchors on the first logged weight. Unchanged goals add no undo step.
     */
    setWeightGoal(targetText: string, startText?: string, unit: WeightUnit = 'kg', exactTargetKg?: number | null, exactStartKg?: number | null): WeightGoal | null {
      if (ctx.state.ui.sidePanel !== 'habits') return null;
      const targetKg = exactTargetKg != null ? exactTargetKg : parseInUnit(targetText, unit);
      if (targetKg === null) return null;
      let startKg: number | undefined;
      if (exactStartKg != null) {
        startKg = exactStartKg;
      } else if (startText && startText.trim()) {
        const parsedStart = parseInUnit(startText, unit);
        if (parsedStart === null) return null;
        startKg = parsedStart;
      } else {
        const hbId = habitsBoard();
        const hb = hbId ? ctx.workspace().boards[hbId] : undefined;
        const entries = weightEntries(hb && weightCard(hb));
        startKg = entries.length ? entries[entries.length - 1].kg : undefined;
      }
      const goal: WeightGoal = startKg !== undefined ? { startKg, targetKg } : { targetKg };
      const hbId = habitsBoard();
      const existing = hbId ? ctx.workspace().boards[hbId]?.weightGoal : undefined;
      if (existing && existing.targetKg === goal.targetKg && existing.startKg === goal.startKg) return existing;
      const id = ensureHabitsBoard();
      ctx.commitTo(id, (b) => ({ ...b, weightGoal: goal }));
      return goal;
    },
    /** Clears the synced weight goal on the Habits board (1-step Undo). */
    clearWeightGoal() {
      const id = habitsBoard();
      if (!id) return;
      ctx.commitTo(id, (b) => {
        if (!b.weightGoal) return b;
        const { weightGoal: _dropped, ...rest } = b;
        return rest;
      });
    },
  };
}
