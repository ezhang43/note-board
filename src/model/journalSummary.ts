import type { DayKey } from './calendar';
import { archivedHabits, findHabitsBoard, habitList, isHabit, tickedDays, weightCard, weightEntries } from './habits';
import type { TodayFocus } from './pomodoro';
import { plainOf, type Block, type Rich } from './richText';
import type { TodoItem } from './types';
import { boardTree, type Workspace } from './workspace';

// 1-Click "Insert today’s summary" for Daily Journal (#03).
// Pure collector + Rich block builder: strictly user-triggered, never auto-writes,
// preserves existing rich text, and commits as a single Undo step via appStore.setJournal.

const MAX_COMPLETED = 30;
const HABIT_OR_WEIGHT_LINE = /^\d{4}-\d{2}-\d{2}(?: \d{2,3}\.\d{1,2})?$/;

export interface TodaySummary {
  completed: string[];
  completedOverflow: number;
  habitsDone: string[];
  habitsTotal: number;
  weightKg: number | null;
  focus: { rounds: number; minutes: number } | null;
}

function collectDoneOn(items: readonly TodoItem[], today: DayKey, push: (text: string) => void) {
  for (const item of items) {
    if (item.wontDo && !item.done) continue;
    if (item.done && item.doneOn === today) push(item.text);
    if (item.children.length) collectDoneOn(item.children, today, push);
  }
}

function collectCleaned(items: readonly TodoItem[], groupDate: string, today: DayKey, push: (text: string) => void) {
  for (const item of items) {
    if (item.wontDo && !item.done) continue;
    const matched = item.done && (item.doneOn ? item.doneOn === today : groupDate === today);
    if (matched && !HABIT_OR_WEIGHT_LINE.test(item.text.trim())) push(item.text);
    if (item.children.length) collectCleaned(item.children, groupDate, today, push);
  }
}

/**
 * Gathers today's completed items across all openable boards (skipping habit and weight cards on every board),
 * today's ticked habits and weight from the user's own Habits board, and today's completed focus rounds.
 */
export function collectTodaySummary(
  ws: Workspace,
  shared: string[],
  today: DayKey,
  focus: TodayFocus | null | undefined,
): TodaySummary {
  const habitsId = findHabitsBoard(ws, shared);
  const completed: string[] = [];
  const seen = new Set<string>();
  const pushCompleted = (raw: string) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    completed.push(text);
  };

  for (const { id } of boardTree(ws)) {
    const board = ws.boards[id];
    if (!board) continue;
    const wCardId = weightCard(board)?.id;
    // Cleaned-up items (walking sub-items too), matching item.doneOn === today when set, else group.date === today.
    for (const card of Object.values(board.cards)) {
      if (card.kind !== 'completed') continue;
      for (const group of card.groups) {
        for (const entry of group.entries) collectCleaned([entry.item], group.date, today, pushCompleted);
      }
    }
    // Active items ticked today (doneOn === today), skipping habit and weight cards on every board.
    for (const card of Object.values(board.cards)) {
      if (card.kind !== 'todo') continue;
      if (card.id === wCardId) continue;
      const habit: boolean = isHabit(card);
      if (!habit) collectDoneOn(card.items, today, pushCompleted);
    }
  }

  let habitsDone: string[] = [];
  let habitsTotal = 0;
  let weightKg: number | null = null;
  if (habitsId && ws.boards[habitsId]) {
    const hb = ws.boards[habitsId];
    // One ticked today and then archived still counts as done today.
    const habits = [...habitList(hb), ...archivedHabits(hb).filter((h) => tickedDays(h).has(today))];
    habitsTotal = habits.length;
    habitsDone = habits
      .filter((h) => tickedDays(h).has(today))
      .map((h) => h.title.trim() || 'Untitled habit');
    const todayWeight = weightEntries(weightCard(hb)).find((e) => e.day === today);
    weightKg = todayWeight ? todayWeight.kg : null;
  }

  const todayFocus =
    focus && focus.day === today && focus.rounds > 0 && focus.minutes > 0
      ? { rounds: focus.rounds, minutes: focus.minutes }
      : null;

  const overflow = Math.max(0, completed.length - MAX_COMPLETED);
  return {
    completed: completed.slice(0, MAX_COMPLETED),
    completedOverflow: overflow,
    habitsDone,
    habitsTotal,
    weightKg,
    focus: todayFocus,
  };
}

/**
 * Appends a structured Rich summary block to `existing` without altering existing blocks or marks.
 * Returns null when nothing was logged for today so the caller makes no unnecessary edit.
 */
export function buildSummaryRich(existing: Rich, summary: TodaySummary): Rich | null {
  const bullets: Block[] = [];
  if (summary.focus) {
    const { rounds, minutes } = summary.focus;
    bullets.push({
      type: 'bullet',
      runs: [{ text: `Focus: ${rounds} ${rounds === 1 ? 'round' : 'rounds'} (${minutes} min)` }],
    });
  }
  if (summary.habitsDone.length > 0) {
    bullets.push({
      type: 'bullet',
      runs: [{ text: `Habits (${summary.habitsDone.length}/${summary.habitsTotal}): ${summary.habitsDone.join(', ')}` }],
    });
  }
  if (summary.weightKg !== null) {
    bullets.push({
      type: 'bullet',
      runs: [{ text: `Weight: ${summary.weightKg.toFixed(1)} kg` }],
    });
  }
  for (const item of summary.completed) {
    bullets.push({ type: 'bullet', runs: [{ text: `Done: ${item}` }] });
  }
  if (summary.completedOverflow > 0) {
    bullets.push({
      type: 'bullet',
      runs: [{ text: `…and ${summary.completedOverflow} more completed today` }],
    });
  }
  if (!bullets.length) return null;

  const heading: Block = { type: 'p', runs: [{ text: 'Today’s summary', b: true }] };
  const trailing: Block = { type: 'p', runs: [{ text: '' }] };
  const summaryBlocks: Block[] = [heading, ...bullets, trailing];

  if (!plainOf(existing).trim()) return summaryBlocks;
  const last = existing[existing.length - 1];
  const endsBlank = last?.type === 'p' && plainOf([last]).trim() === '';
  return endsBlank ? [...existing, ...summaryBlocks] : [...existing, { type: 'p', runs: [{ text: '' }] }, ...summaryBlocks];
}
