import { describe, expect, it } from 'vitest';
import { addCard, createBoard, renameBoard } from './board';
import { doneCount, isFinished, mergeNextItem, pasteItemsAfter, reopenAbove, setItemNote, setItemsDone, toggleWontDo } from './checklist';
import { cleanUp, deleteTicked, restoreEntry, tickedCount } from './completed';
import { parseBoard, serializeBoard } from './persist';
import { deleteRange } from './wordRange';
import { boardAsMarkdown } from './exportText';
import { createCard } from './cards';
import { parseKg, parseLbs, weightEntries, withWeight } from './habits';
import { collectTodaySummary } from './journalSummary';
import { mergeBoards } from './merge';
import { clonePublicBoard, readPublicPage, serializePublicPage } from './publicPage';
import { findMatches } from './search';
import type { Board, TodoCard, TodoItem } from './types';
import { doneItems } from './visualizer';
import { kgToDisplay, weightGoalProgress } from './weightTrend';
import { SHARE_VERSION, WORKSPACE_VERSION } from './workspace';

describe('synced delighters v8 schema & model rules', () => {
  it('keeps WORKSPACE_VERSION and SHARE_VERSION together, at least 8', () => {
    expect(WORKSPACE_VERSION).toBeGreaterThanOrEqual(8);
    expect(SHARE_VERSION).toBe(WORKSPACE_VERSION);
  });

  describe('#05 Won’t Do checklist state', () => {
    it('is mutually exclusive with done, excluded from doneCount, Visualizer and Journal, and sweeps & restores cleanly', () => {
      const items: TodoItem[] = [
        { id: 'i1', text: 'Ship v1', done: true, doneOn: '2026-12-31', children: [] },
        { id: 'i2', text: 'Old idea', done: false, children: [] },
        { id: 'i3', text: 'Write docs', done: false, children: [] },
      ];

      // Mark i2 as Won't Do.
      const withWont = toggleWontDo(items, ['i2']);
      expect(withWont[1].wontDo).toBe(true);
      expect(withWont[1].done).toBe(false);
      expect(withWont[1].doneOn).toBeUndefined();
      // Excluded from doneCount denominator & numerator: 1 of 2 real items done.
      expect(doneCount(withWont)).toEqual({ done: 1, total: 2 });

      // Marking a done item Won't Do clears done and doneOn.
      const flipped = toggleWontDo(withWont, ['i1']);
      expect(flipped[0].wontDo).toBe(true);
      expect(flipped[0].done).toBe(false);
      expect(flipped[0].doneOn).toBeUndefined();

      // Ticking a Won't Do item clears wontDo cleanly.
      const reticked = setItemsDone(flipped, ['i1'], true, '2026-12-31');
      expect(reticked[0].done).toBe(true);
      expect(reticked[0].wontDo).toBeUndefined();

      // Clean up sweeps both done and wontDo items; Visualizer and Journal ignore wontDo items!
      let b = renameBoard(createBoard(), 'Work');
      b = addCard(
        b,
        { id: 't1', kind: 'todo', title: 'Sprint', color: 'stone', collapsed: false, x: 0, y: 0, w: null, h: null, items: withWont, completedOpen: true },
        { type: 'loose', x: 0, y: 0 },
      );
      expect(isFinished(withWont[1])).toBe(true);
      const cleaned = cleanUp(b, '2026-12-31', { type: 'loose', x: 0, y: 0 });
      expect(cleaned.count).toBe(2);
      const ws = { home: 'h', boards: { h: cleaned.board } };
      // Visualizer counts ONLY Ship v1, NOT Old idea.
      expect(doneItems(ws).map((d) => d.text)).toEqual(['Ship v1']);
      // Journal summary counts ONLY Ship v1, NOT Old idea.
      expect(collectTodaySummary(ws, [], '2026-12-31', null).completed).toEqual(['Ship v1']);

      // Restoring the wontDo item from Completed sends it back open (wontDo cleared).
      const restored = restoreEntry(cleaned.board, 'i2', { type: 'loose', x: 0, y: 0 }).board;
      const list = restored.cards.t1 as TodoCard;
      const back = list.items.find((x) => x.id === 'i2')!;
      expect(back.done).toBe(false);
      expect(back.wontDo).toBeUndefined();
    });

    it('exports Won’t Do as - [-] and item notes as indented quotes in Markdown', () => {
      let b = renameBoard(createBoard(), 'Plan');
      const items: TodoItem[] = [
        { id: 'i1', text: 'Keep me', done: false, note: 'Context line 1\nContext line 2', children: [] },
        { id: 'i2', text: 'Skip me', done: false, wontDo: true, children: [] },
      ];
      b = addCard(
        b,
        { id: 't1', kind: 'todo', title: 'Tasks', color: 'stone', collapsed: false, x: 0, y: 0, w: null, h: null, items, completedOpen: true },
        { type: 'loose', x: 0, y: 0 },
      );
      const md = boardAsMarkdown(b);
      expect(md).toContain('- [ ] Keep me');
      expect(md).toContain('> Context line 1');
      expect(md).toContain('> Context line 2');
      expect(md).toContain('- [-] Skip me');
    });
  });

  describe('#08 Quiet Note under bullet & #01 Public redaction / cloning / merge', () => {
    it('sets, updates, clears, searches, redacts ?join= links, and merges item notes & scenes', () => {
      const items: TodoItem[] = [{ id: 'i1', text: 'Call dentist', done: false, children: [] }];
      const withNote = setItemNote(items, 'i1', 'Ask about Tuesday slot https://app.test/?join=abc.secretkey123456');
      expect(withNote[0].note).toContain('Ask about Tuesday slot');
      expect(setItemNote(withNote, 'i1', '')[0].note).toBeUndefined();

      let b: Board = {
        ...renameBoard(createBoard(), 'Trip'),
        scenes: [{ id: 's1', name: 'Overview https://app.test/?join=abc.secretkey123456', x: 100, y: 200, zoom: 1 }],
      };
      b = addCard(
        b,
        { id: 't1', kind: 'todo', title: 'Errands', color: 'stone', collapsed: false, x: 0, y: 0, w: null, h: null, items: withNote, completedOpen: true },
        { type: 'loose', x: 0, y: 0 },
      );

      // Search finds text inside item notes.
      expect(findMatches(b, 'Tuesday').map((m) => m.key)).toEqual(['item-note:t1:i1']);

      // Public snapshot redacts ?join= links in BOTH item.note AND scene names!
      const raw = serializePublicPage(b, {});
      expect(raw).not.toContain('secretkey123456');
      const pub = readPublicPage(raw)!;
      expect((pub.board.cards.t1 as TodoCard).items[0].note).toContain('Private link');
      expect(pub.board.scenes?.[0].name).toContain('Private link');

      // 3-way merge keeps scenes added independently on two devices AND keeps text + note edits on the same item.
      const base = b;
      const mine: Board = {
        ...base,
        scenes: [...base.scenes!, { id: 's_mine', name: 'Mine', x: 10, y: 20, zoom: 1 }],
        cards: {
          ...base.cards,
          t1: {
            ...(base.cards.t1 as TodoCard),
            items: [{ ...(base.cards.t1 as TodoCard).items[0], text: 'Call dentist ASAP' }],
          },
        },
      };
      const theirs: Board = {
        ...base,
        scenes: [...base.scenes!, { id: 's_theirs', name: 'Theirs', x: 30, y: 40, zoom: 1.5 }],
        cards: {
          ...base.cards,
          t1: {
            ...(base.cards.t1 as TodoCard),
            items: [{ ...(base.cards.t1 as TodoCard).items[0], note: 'Updated note' }],
          },
        },
      };
      const merged = mergeBoards(base, mine, theirs);
      expect(merged.scenes?.[0].id).toBe('s1');
      expect(new Set(merged.scenes?.map((s) => s.id))).toEqual(new Set(['s1', 's_mine', 's_theirs']));
      const mergedItem = (merged.cards.t1 as TodoCard).items[0];
      expect(mergedItem.text).toBe('Call dentist ASAP');
      expect(mergedItem.note).toBe('Updated note');
    });
  });

  describe('#07b Lossless kg | lbs storage and synced weight goal milestones', () => {
    it('round-trips EVERY 0.1 lb value from 44.1 to 881.8 through canonical 0.01 kg storage without drift', () => {
      expect(parseLbs('44.0')).toBeNull();
      expect(parseLbs('881.9')).toBeNull();
      expect(parseKg('19.9')).toBeNull();
      expect(parseKg('400.1')).toBeNull();

      let card = createCard('todo', 'w1') as TodoCard;
      card.title = 'Weight';
      // Exhaustively verify all 8,378 values in [44.1, 881.8].
      for (let tenths = 441; tenths <= 8818; tenths++) {
        const lbs = tenths / 10;
        const kg = parseLbs(lbs.toFixed(1));
        expect(kg).not.toBeNull();
        const back = kgToDisplay(kg!, 'lbs');
        expect(back).toBe(lbs);
      }
      // Verify 2-decimal kg entry survives card serialization/parsing.
      const kg1002 = parseLbs('100.2')!;
      card = withWeight(card, '2026-12-31', kg1002);
      const parsed = weightEntries(card);
      expect(parsed).toEqual([{ day: '2026-12-31', kg: kg1002 }]);
      expect(kgToDisplay(parsed[0].kg, 'lbs')).toBe(100.2);
    });

    it('computes goal progress and 25/50/75/100% milestones for loss, gain, and reached targets', () => {
      const loss = weightGoalProgress({ startKg: 80, targetKg: 70 }, 75);
      expect(loss.pct).toBeCloseTo(50, 5);
      expect(loss.reached).toBe(false);
      expect(loss.remainingKg).toBeCloseTo(5, 5);
      expect(loss.milestones.map((m) => m.reached)).toEqual([true, true, false, false]);

      const gain = weightGoalProgress({ startKg: 60, targetKg: 70 }, 67.5);
      expect(gain.pct).toBeCloseTo(75, 5);
      expect(gain.reached).toBe(false);
      expect(gain.milestones.map((m) => m.reached)).toEqual([true, true, true, false]);

      const done = weightGoalProgress({ startKg: 80, targetKg: 70 }, 69.5);
      expect(done.pct).toBe(100);
      expect(done.reached).toBe(true);
      expect(done.milestones.every((m) => m.reached)).toBe(true);

      // Review M7: goal set before any weigh-in omits startKg and anchors on the first weigh-in.
      const deferred = weightGoalProgress({ targetKg: 70 }, 75, 80, 'kg');
      expect(deferred.pct).toBeCloseTo(50, 5);
      expect(deferred.reached).toBe(false);
      expect(deferred.milestones.map((m) => m.reached)).toEqual([true, true, false, false]);

      // Review L4: 154.4 lbs (70.03 kg) toward a 70.0 kg goal displays 70.0 kg and reads Goal reached (never 0.0 to go).
      const roundedHit = weightGoalProgress({ startKg: 75, targetKg: 70 }, 70.03, undefined, 'kg');
      expect(roundedHit.reached).toBe(true);
      expect(roundedHit.pct).toBe(100);
    });
  });

  describe('Claude review regressions (M6, M8, L7, L10b, mutual exclusion on parse)', () => {
    it('M6: pasteItemsAfter, reopenAbove, and mergeNextItem preserve Won’t do and ticked parents', () => {
      const base: TodoItem[] = [{ id: 'a', text: 'Anchor', done: false, children: [] }];
      const tickedWithWontSub: TodoItem = {
        id: 'p1',
        text: 'Parent',
        done: true,
        children: [
          { id: 'c1', text: 'Done sub', done: true, children: [] },
          { id: 'c2', text: 'Skipped sub', done: false, wontDo: true, children: [] },
        ],
      };
      const pasted1 = pasteItemsAfter(base, 'a', [tickedWithWontSub]);
      expect(pasted1[1].done).toBe(true);
      expect(pasted1[1].children[1].wontDo).toBe(true);

      // Won't do parent with an open sub-item keeps its Won't do state on paste.
      const wontParent: TodoItem = {
        id: 'p2',
        text: 'Deferred',
        done: false,
        wontDo: true,
        children: [{ id: 'c3', text: 'Sub', done: false, children: [] }],
      };
      const pasted2 = pasteItemsAfter(base, 'a', [wontParent]);
      expect(pasted2[1].wontDo).toBe(true);

      // Putting a Won't do item under a ticked parent does not untick the parent.
      const nested: TodoItem[] = [
        { id: 'p3', text: 'Parent', done: true, children: [{ id: 'c4', text: 'Skipped', done: false, wontDo: true, children: [] }] },
      ];
      reopenAbove(nested, nested[0].children[0]);
      expect(nested[0].done).toBe(true);

      // Joining two Won't do items preserves Won't do.
      const pair: TodoItem[] = [
        { id: 'w1', text: 'Skip A', done: false, wontDo: true, children: [] },
        { id: 'w2', text: ' Skip B', done: false, wontDo: true, children: [] },
      ];
      const merged = mergeNextItem(pair, 'w1')!;
      expect(merged.items).toHaveLength(1);
      expect(merged.items[0].wontDo).toBe(true);
      expect(merged.items[0].done).toBe(false);
    });

    it('M8: destructive deleteTicked (Ctrl+Shift+Backspace) excludes Won’t do items while Clean up sweeps them', () => {
      let b = createBoard();
      const card: TodoCard = {
        ...(createCard('todo', 'l1') as TodoCard),
        title: 'List',
        items: [
          { id: 'i1', text: 'Done task', done: true, children: [] },
          { id: 'i2', text: 'Skipped task', done: false, wontDo: true, children: [] },
          { id: 'i3', text: 'Open task', done: false, children: [] },
        ],
      };
      b = addCard(b, card, { type: 'loose', x: 0, y: 0 });
      expect(tickedCount(b)).toBe(1);
      const afterDel = deleteTicked(b);
      expect((afterDel.cards.l1 as TodoCard).items.map((i) => i.text)).toEqual(['Skipped task', 'Open task']);
      const afterClean = cleanUp(b, '2026-12-31', { type: 'loose', x: 0, y: 0 }).board;
      expect((afterClean.cards.l1 as TodoCard).items.map((i) => i.text)).toEqual(['Open task']);
    });

    it('L7: deleting a word highlight across items preserves the surviving tail item’s quiet note', () => {
      const items: TodoItem[] = [
        { id: 'i1', text: 'Hello world', done: false, children: [] },
        { id: 'i2', text: 'keep me', done: false, note: 'Important code 42', children: [] },
      ];
      const res = deleteRange(items, { anchor: { id: 'i1', offset: 6 }, focus: { id: 'i2', offset: 5 } }, '')!;
      expect(res.items).toHaveLength(1);
      expect(res.items[0].text).toBe('Hello me');
      expect(res.items[0].note).toBe('Important code 42');
    });

    it('L10b & parse nit: Won’t do subtrees stay out of Journal and Visualizer, and parseBoard enforces done/wontDo mutual exclusion', () => {
      let b = createBoard();
      const card: TodoCard = {
        ...(createCard('todo', 'l1') as TodoCard),
        title: 'List',
        items: [
          {
            id: 'p',
            text: 'Skipped epic',
            done: false,
            wontDo: true,
            children: [{ id: 'sub', text: 'Old ticked sub', done: true, doneOn: '2026-12-31', children: [] }],
          },
        ],
      };
      b = addCard(b, card, { type: 'loose', x: 0, y: 0 });
      const cleaned = cleanUp(b, '2026-12-31', { type: 'loose', x: 0, y: 0 }).board;
      const ws = { home: 'home', boards: { home: cleaned } };
      expect(collectTodaySummary(ws, [], '2026-12-31', null).completed).toEqual([]);
      expect(doneItems(ws)).toEqual([]);

      // Corrupted item with both done: true and wontDo: true drops wontDo on parse.
      const raw = JSON.parse(serializeBoard(b));
      raw.board.cards.l1.items[0].done = true;
      raw.board.cards.l1.items[0].wontDo = true;
      const parsed = parseBoard(JSON.stringify(raw))!;
      expect((parsed.cards.l1 as TodoCard).items[0].done).toBe(true);
      expect((parsed.cards.l1 as TodoCard).items[0].wontDo).toBeUndefined();
    });

    it('clonePublicBoard preserves v8 scenes (with fresh ids), Won’t do, and quiet bullet notes while stripping doneOn and ?join= links', () => {
      let b = renameBoard(createBoard(), 'Public Roadmap');
      b.scenes = [{ id: 'sc_orig', name: 'Zone https://app.test/?join=s1.secret123456', x: 300, y: 200, zoom: 1.1 }];
      const card: TodoCard = {
        ...(createCard('todo', 'l1') as TodoCard),
        title: 'Tasks',
        items: [
          { id: 'i1', text: 'Ship', done: true, doneOn: '2026-12-31', note: 'Details', children: [] },
          { id: 'i2', text: 'Skip', done: false, wontDo: true, note: 'See https://app.test/?join=s2.secret999999', children: [] },
        ],
      };
      b = addCard(b, card, { type: 'loose', x: 0, y: 0 });
      const cloned = clonePublicBoard(b);
      expect(cloned.scenes).toHaveLength(1);
      expect(cloned.scenes![0].id).not.toBe('sc_orig');
      expect(cloned.scenes![0].name).toContain('Private link');
      expect(cloned.scenes![0].name).not.toContain('secret123456');
      const clonedCard = Object.values(cloned.cards)[0] as TodoCard;
      expect(clonedCard.items[0].doneOn).toBeUndefined();
      expect(clonedCard.items[0].note).toBe('Details');
      expect(clonedCard.items[1].wontDo).toBe(true);
      expect(clonedCard.items[1].note).toContain('Private link');
      expect(clonedCard.items[1].note).not.toContain('secret999999');
    });
  });
});
