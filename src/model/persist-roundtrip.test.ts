import { describe, expect, it } from 'vitest';
import { COLOR_KEYS, type ColorKey } from './palette';
import { readBoard, serializeBoard } from './persist';
import { SIZE_STEPS, type Block, type BlockType, type Highlight, type Run, type RunFont, type RunSize } from './richText';
import type { Board, BoardCard, Card, Column, CompletedCard, CompletedEntry, LinkCard, NoteCard, Scene, TextStyle, TodoCard, TodoItem, WeightGoal } from './types';
import type { TrashedBoard, TrashedCard } from './trash';
import { readWorkspace, serializeWorkspace, WORKSPACE_VERSION } from './workspace';

// Every saved field survives save, load and save again (review pass, job 156). The fixtures are typed
// `Required<...>`, so `npm run typecheck` forces anyone who adds a field to a card, item, container or
// board to add it here too, and this test then fails until persist.ts reads that field back. A field
// that is silently dropped on load is saved over, and synced away, without any error.

const style: Required<TextStyle> = { size: 'large', bold: true, italic: true, underline: true, font: 'serif' };
const base = { color: 'rose', collapsed: true, w: 300, h: 200, titleColor: 'tomato', collapsedH: 60, style, locked: true } as const;

const subItem: Required<TodoItem> = { id: 'i2', text: 'sub', done: false, children: [], style, folded: true, estimate: 15, doneOn: '2026-11-10', wontDo: true, note: 'Sub details' };
const item: Required<TodoItem> = { id: 'i1', text: 'top', done: false, children: [subItem], style, folded: true, estimate: 90, doneOn: '2026-11-09', wontDo: true, note: 'Item details' };

const run: Required<Run> = { text: 'Hi', b: true, i: true, u: true, s: true, size: 'small', font: 'hand', hl: 'yellow' };
const block: Required<Block> = { type: 'number', indent: 1, paren: true, runs: [run, { text: ' there', size: 24 }] };
const note: Required<NoteCard> = { ...base, id: 'n1', kind: 'note', x: 20, y: 40, text: 'Hi', rich: [block, { type: 'hr', runs: [{ text: '---' }] }], general: 1, estimate: 30 };
const todo: Required<TodoCard> = { ...base, id: 't1', kind: 'todo', x: 400, y: 80, title: 'List', items: [item], completedOpen: true };
const link: Required<LinkCard> = { ...base, id: 'l1', kind: 'link', x: 400, y: 400, title: 'Docs', url: 'https://example.com' };
const entry: Required<CompletedEntry> = { item: { ...subItem, id: 'i9' }, fromCardId: 't1', fromTitle: 'List', fromParentId: 'i1' };
const completed: Required<CompletedCard> = { ...base, id: 'k1', kind: 'completed', x: 800, y: 0, groups: [{ date: '2026-10-20', entries: [entry] }] };
const boardCard: Required<BoardCard> = { ...base, id: 'b1', kind: 'board', x: 800, y: 300, boardId: 'sub' };
// A size in px (the size box, owner request 2026-11-19) beside the old words above.
const column: Required<Column> = { id: 'c1', title: 'Col', x: 0, y: 500, w: 360, h: 500, color: 'ocean', collapsed: true, cardIds: ['n1'], style: { ...style, size: 24 }, locked: true };

const scene: Required<Scene> = { id: 's1', name: 'Overview', x: 120, y: 80, zoom: 1.25 };
const weightGoal: Required<WeightGoal> = { startKg: 76.5, targetKg: 70 };

const board: Required<Board> = {
  name: 'Everything',
  snap: false,
  cards: { n1: note, t1: todo, l1: link, k1: completed, b1: boardCard },
  columns: { c1: column },
  order: ['c1', 't1', 'l1', 'k1', 'b1'],
  scenes: [scene],
  weightGoal,
};

describe('save, load, save again', () => {
  it('a board with every field set comes back exactly as it went out', () => {
    const text = serializeBoard(board);
    const back = readBoard(text);
    expect(back).not.toBeNull();
    // Compare the saved JSON, not the objects: toEqual treats a missing field and undefined as the same.
    expect(JSON.parse(serializeBoard(back!))).toEqual(JSON.parse(text));
  });

  it('a workspace of two boards comes back exactly as it went out', () => {
    const text = serializeWorkspace({ home: 'home', boards: { home: board, other: { ...board, name: 'Second', snap: true } } });
    const back = readWorkspace(text);
    expect(back).not.toBeNull();
    expect(JSON.parse(serializeWorkspace(back!.ws))).toEqual(JSON.parse(text));
  });

  it('a workspace with Trash comes back exactly as it went out', () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const trashedCard: Required<TrashedCard> = { boardId: 'home', card: { ...boardCard, boardId: 'gone' }, columnId: 'c1', index: 0 };
    const trashed: Required<TrashedBoard> = { board: { ...board, name: 'Gone' }, deletedAt: now - 1000, cards: [trashedCard] };
    const text = serializeWorkspace({ home: 'home', boards: { home: board }, trash: { gone: trashed } }, now);
    const back = readWorkspace(text, now);
    expect(back).not.toBeNull();
    expect(JSON.parse(serializeWorkspace(back!.ws, now))).toEqual(JSON.parse(text));
  });
});

// Review 137-A M1 (owner: "m1 yes", job 175). An older copy of the app still open somewhere reads
// boards a newer one saved, drops what it doesn't know, and saves that loss everywhere, unless the
// saved version number went up: then it refuses them ("saved by a newer version of the app") and
// never saves over them. So every change to the saved shape must raise WORKSPACE_VERSION. This test
// fails when the shape (every field name, card kind and allowed value) differs from the one recorded
// for the current number. To fix it: raise WORKSPACE_VERSION in src/model/workspace.ts and add the
// new shape below under the new number. Never edit a shape already recorded (it is published).
// A new card kind fails the type check on KINDS below; add a card of it to the fixture above too.
// Not covered, so raise the number by hand for it: a change to a number's range or a length limit
// (an indent of 5, say), which an older app would clamp.

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Fails `npm run typecheck` when a list below no longer matches its type. */
const same = <A, B>(ok: Same<A, B>) => ok;
const KINDS = ['board', 'completed', 'link', 'note', 'todo'] as const;
same<Card['kind'], (typeof KINDS)[number]>(true);
const BLOCK_TYPES = ['bullet', 'h1', 'h2', 'hr', 'number', 'p'] as const;
same<BlockType, (typeof BLOCK_TYPES)[number]>(true);
const SIZES = ['large', 'small'] as const;
// A Journal run's size is also a number of px (owner pick, 2026-10-30), from SIZE_STEPS' first to its last.
same<RunSize, (typeof SIZES)[number] | number>(true);
// A whole box's size is a number of px too (the size box, owner request 2026-11-19).
same<NonNullable<TextStyle['size']>, (typeof SIZES)[number] | number>(true);
const FONTS = ['hand', 'mono', 'rounded', 'serif'] as const;
same<RunFont, (typeof FONTS)[number]>(true);
same<NonNullable<TextStyle['font']>, (typeof FONTS)[number]>(true);
const HIGHLIGHTS = ['blue', 'green', 'pink', 'yellow'] as const;
same<Highlight, (typeof HIGHLIGHTS)[number]>(true);
same<ColorKey, (typeof COLOR_KEYS)[number]>(true);

/** The saved shape: each field's path (ids as `*`, a card's as its kind, list entries as `[]`), then the allowed values. */
function shapeOf(raw: string, safe: Record<string, readonly string[]> = {}, safeItemFields: readonly string[] = [], safeNoteFields: readonly string[] = [], safeRichFields: readonly string[] = [], safeSizeRange?: string, safeBlockFields: readonly string[] = []): string[] {
  const paths = new Set<string>();
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) return v.length ? v.forEach((x) => walk(x, `${path}[]`)) : void paths.add(`${path}[]`);
    if (typeof v !== 'object' || v === null) return void paths.add(path);
    const ids = /(^|\.)(boards|cards|columns|trash)$/.test(path);
    for (const [k, x] of Object.entries(v)) {
      if (safeBlockFields.includes(k) && /(cards\.\w+|columns\.\*|cards\[\]\.card)$/.test(path)) continue; // a card's or container's
      if (safeItemFields.includes(k) && Array.isArray((v as { children?: unknown }).children)) continue; // a checklist item's
      if (safeNoteFields.includes(k) && (v as { kind?: unknown }).kind === 'note') continue; // a note's
      if (safeRichFields.includes(k) && path.endsWith('.rich[]')) continue; // a Journal line's
      const key = !ids ? k : path.endsWith('cards') ? (x as Card).kind : '*';
      walk(x, path ? `${path}.${key}` : key);
    }
  };
  walk(JSON.parse(raw), '');
  const sizeRange = safeSizeRange ?? `${SIZE_STEPS[0]}-${SIZE_STEPS[SIZE_STEPS.length - 1]}`;
  const values = { kind: KINDS, color: [...COLOR_KEYS].sort(), 'rich type': BLOCK_TYPES, size: [...SIZES, sizeRange], font: FONTS, highlight: HIGHLIGHTS, 'rich size': [...SIZES, sizeRange] };
  return [...[...paths].sort(), ...Object.entries(values).map(([k, v]) => `${k}: ${v.filter((x) => !safe[k]?.includes(x)).join(' ')}`)];
}

/** The saved shape of each published version number. */
const SHAPE_3 = [
  'boards.*.cards.board.boardId',
  'boards.*.cards.board.collapsed',
  'boards.*.cards.board.collapsedH',
  'boards.*.cards.board.color',
  'boards.*.cards.board.h',
  'boards.*.cards.board.id',
  'boards.*.cards.board.kind',
  'boards.*.cards.board.style.bold',
  'boards.*.cards.board.style.font',
  'boards.*.cards.board.style.italic',
  'boards.*.cards.board.style.size',
  'boards.*.cards.board.titleColor',
  'boards.*.cards.board.w',
  'boards.*.cards.board.x',
  'boards.*.cards.board.y',
  'boards.*.cards.completed.collapsed',
  'boards.*.cards.completed.collapsedH',
  'boards.*.cards.completed.color',
  'boards.*.cards.completed.groups[].date',
  'boards.*.cards.completed.groups[].entries[].fromCardId',
  'boards.*.cards.completed.groups[].entries[].fromParentId',
  'boards.*.cards.completed.groups[].entries[].fromTitle',
  'boards.*.cards.completed.groups[].entries[].item.children[]',
  'boards.*.cards.completed.groups[].entries[].item.done',
  'boards.*.cards.completed.groups[].entries[].item.id',
  'boards.*.cards.completed.groups[].entries[].item.style.bold',
  'boards.*.cards.completed.groups[].entries[].item.style.font',
  'boards.*.cards.completed.groups[].entries[].item.style.italic',
  'boards.*.cards.completed.groups[].entries[].item.style.size',
  'boards.*.cards.completed.groups[].entries[].item.text',
  'boards.*.cards.completed.h',
  'boards.*.cards.completed.id',
  'boards.*.cards.completed.kind',
  'boards.*.cards.completed.style.bold',
  'boards.*.cards.completed.style.font',
  'boards.*.cards.completed.style.italic',
  'boards.*.cards.completed.style.size',
  'boards.*.cards.completed.titleColor',
  'boards.*.cards.completed.w',
  'boards.*.cards.completed.x',
  'boards.*.cards.completed.y',
  'boards.*.cards.link.collapsed',
  'boards.*.cards.link.collapsedH',
  'boards.*.cards.link.color',
  'boards.*.cards.link.h',
  'boards.*.cards.link.id',
  'boards.*.cards.link.kind',
  'boards.*.cards.link.style.bold',
  'boards.*.cards.link.style.font',
  'boards.*.cards.link.style.italic',
  'boards.*.cards.link.style.size',
  'boards.*.cards.link.title',
  'boards.*.cards.link.titleColor',
  'boards.*.cards.link.url',
  'boards.*.cards.link.w',
  'boards.*.cards.link.x',
  'boards.*.cards.link.y',
  'boards.*.cards.note.collapsed',
  'boards.*.cards.note.collapsedH',
  'boards.*.cards.note.color',
  'boards.*.cards.note.h',
  'boards.*.cards.note.id',
  'boards.*.cards.note.kind',
  'boards.*.cards.note.rich[].indent',
  'boards.*.cards.note.rich[].runs[].b',
  'boards.*.cards.note.rich[].runs[].font',
  'boards.*.cards.note.rich[].runs[].hl',
  'boards.*.cards.note.rich[].runs[].i',
  'boards.*.cards.note.rich[].runs[].s',
  'boards.*.cards.note.rich[].runs[].size',
  'boards.*.cards.note.rich[].runs[].text',
  'boards.*.cards.note.rich[].runs[].u',
  'boards.*.cards.note.rich[].type',
  'boards.*.cards.note.style.bold',
  'boards.*.cards.note.style.font',
  'boards.*.cards.note.style.italic',
  'boards.*.cards.note.style.size',
  'boards.*.cards.note.text',
  'boards.*.cards.note.titleColor',
  'boards.*.cards.note.w',
  'boards.*.cards.note.x',
  'boards.*.cards.note.y',
  'boards.*.cards.todo.collapsed',
  'boards.*.cards.todo.collapsedH',
  'boards.*.cards.todo.color',
  'boards.*.cards.todo.completedOpen',
  'boards.*.cards.todo.h',
  'boards.*.cards.todo.id',
  'boards.*.cards.todo.items[].children[].children[]',
  'boards.*.cards.todo.items[].children[].done',
  'boards.*.cards.todo.items[].children[].id',
  'boards.*.cards.todo.items[].children[].style.bold',
  'boards.*.cards.todo.items[].children[].style.font',
  'boards.*.cards.todo.items[].children[].style.italic',
  'boards.*.cards.todo.items[].children[].style.size',
  'boards.*.cards.todo.items[].children[].text',
  'boards.*.cards.todo.items[].done',
  'boards.*.cards.todo.items[].id',
  'boards.*.cards.todo.items[].style.bold',
  'boards.*.cards.todo.items[].style.font',
  'boards.*.cards.todo.items[].style.italic',
  'boards.*.cards.todo.items[].style.size',
  'boards.*.cards.todo.items[].text',
  'boards.*.cards.todo.kind',
  'boards.*.cards.todo.style.bold',
  'boards.*.cards.todo.style.font',
  'boards.*.cards.todo.style.italic',
  'boards.*.cards.todo.style.size',
  'boards.*.cards.todo.title',
  'boards.*.cards.todo.titleColor',
  'boards.*.cards.todo.w',
  'boards.*.cards.todo.x',
  'boards.*.cards.todo.y',
  'boards.*.columns.*.cardIds[]',
  'boards.*.columns.*.collapsed',
  'boards.*.columns.*.color',
  'boards.*.columns.*.h',
  'boards.*.columns.*.id',
  'boards.*.columns.*.style.bold',
  'boards.*.columns.*.style.font',
  'boards.*.columns.*.style.italic',
  'boards.*.columns.*.style.size',
  'boards.*.columns.*.title',
  'boards.*.columns.*.w',
  'boards.*.columns.*.x',
  'boards.*.columns.*.y',
  'boards.*.name',
  'boards.*.order[]',
  'boards.*.snap',
  'home',
  'version',
  'kind: board completed link note todo',
  'color: aqua butter coral emerald grass lavender lime magenta mint ocean orchid peach periwinkle rose sage sand sky slate stone sunflower tangerine teal tomato violet',
  'rich type: bullet h1 h2 number p',
  'size: large small',
  'font: hand mono rounded serif',
  'highlight: blue green pink yellow',
];
const SAVED_SHAPES: Record<number, string[]> = {
  3: SHAPE_3,
  // Journal text sizes as numbers of px (owner pick, 2026-10-30): an older app would drop them.
  4: [...SHAPE_3, 'rich size: large small 10-36'],
  // Journal plain text drawn at 14px and a size of 16 saved (owner request, 2026-11-11; owner pick B):
  // an older app would read a saved 16 as plain and drop it on save. The fields recorded read-safe
  // under 4 are ordinary fields here.
  5: [
    ...[
      ...SHAPE_3.filter((s) => !s.includes(': ')),
      'boards.*.cards.completed.groups[].entries[].item.folded',
      'boards.*.cards.note.general',
      'boards.*.cards.todo.items[].children[].folded',
      'boards.*.cards.todo.items[].folded',
    ].sort(),
    ...SHAPE_3.filter((s) => s.includes(': ')).map((s) => (s.startsWith('rich type:') ? 'rich type: bullet h1 h2 hr number p' : s)),
    'rich size: large small 10-36',
  ],
};
// Time estimates on notes and checklist items, and the day an item was ticked (job saved-estimate-doneon):
// raised so a copy of the app or connector made before them never saves over them and drops them.
SAVED_SHAPES[6] = [
  ...[
    ...SAVED_SHAPES[5].filter((s) => !s.includes(': ')),
    'boards.*.cards.completed.groups[].entries[].item.doneOn',
    'boards.*.cards.completed.groups[].entries[].item.estimate',
    'boards.*.cards.note.estimate',
    'boards.*.cards.todo.items[].children[].doneOn',
    'boards.*.cards.todo.items[].children[].estimate',
    'boards.*.cards.todo.items[].doneOn',
    'boards.*.cards.todo.items[].estimate',
  ].sort(),
  ...SAVED_SHAPES[5].filter((s) => s.includes(': ')),
];
// Board Trash (30-day soft delete, job 376): raised so older copies of the app refuse instead of dropping Trash.
const TRASH_BOARD_FIELDS = SAVED_SHAPES[6]
  .filter((s) => s.startsWith('boards.*.'))
  .map((s) => `trash.*.board.${s.slice('boards.*.'.length)}`);
SAVED_SHAPES[7] = [
  ...[
    ...SAVED_SHAPES[6].filter((s) => !s.includes(': ')),
    'boards.*.cards.note.rich[].paren',
    ...TRASH_BOARD_FIELDS,
    'trash.*.board.cards.note.rich[].paren',
    'trash.*.cards[].boardId',
    'trash.*.cards[].card.boardId',
    'trash.*.cards[].card.collapsed',
    'trash.*.cards[].card.collapsedH',
    'trash.*.cards[].card.color',
    'trash.*.cards[].card.h',
    'trash.*.cards[].card.id',
    'trash.*.cards[].card.kind',
    'trash.*.cards[].card.style.bold',
    'trash.*.cards[].card.style.font',
    'trash.*.cards[].card.style.italic',
    'trash.*.cards[].card.style.size',
    'trash.*.cards[].card.titleColor',
    'trash.*.cards[].card.w',
    'trash.*.cards[].card.x',
    'trash.*.cards[].card.y',
    'trash.*.cards[].columnId',
    'trash.*.cards[].index',
    'trash.*.deletedAt',
  ].sort(),
  ...SAVED_SHAPES[6].filter((s) => s.includes(': ')).map((s) => (s.startsWith('size:') ? 'size: large small 10-36' : s)),
];
// Synced delighters v8 (#01 camera scenes, #05 Won't Do, #07b synced weight goal + lossless 0.01 kg lbs, #08 quiet item note):
// raised so older copies of the app refuse instead of dropping new fields; also locks in the widened 8-72 text size range.
const V8_BOARD_FIELDS = [
  'boards.*.cards.completed.groups[].entries[].item.note',
  'boards.*.cards.completed.groups[].entries[].item.wontDo',
  'boards.*.cards.todo.items[].children[].note',
  'boards.*.cards.todo.items[].children[].wontDo',
  'boards.*.cards.todo.items[].note',
  'boards.*.cards.todo.items[].wontDo',
  'boards.*.scenes[].id',
  'boards.*.scenes[].name',
  'boards.*.scenes[].x',
  'boards.*.scenes[].y',
  'boards.*.scenes[].zoom',
  'boards.*.weightGoal.startKg',
  'boards.*.weightGoal.targetKg',
];
SAVED_SHAPES[8] = [
  ...[
    ...SAVED_SHAPES[7].filter((s) => !s.includes(': ')),
    ...V8_BOARD_FIELDS,
    ...V8_BOARD_FIELDS.map((s) => `trash.*.board.${s.slice('boards.*.'.length)}`),
  ].sort(),
  ...SAVED_SHAPES[7]
    .filter((s) => s.includes(': '))
    .map((s) =>
      s.startsWith('size:') ? 'size: large small 8-72' : s.startsWith('rich size:') ? 'rich size: large small 8-72' : s,
    ),
];
// 9: underline on a whole text box (owner request, 2027-01-02), wherever a box's format is saved.
SAVED_SHAPES[9] = [
  ...[...SAVED_SHAPES[8], ...SAVED_SHAPES[8].filter((s) => s.endsWith('.style.italic')).map((s) => s.replace(/italic$/, 'underline'))]
    .filter((s) => !s.includes(': '))
    .sort(),
  ...SAVED_SHAPES[8].filter((s) => s.includes(': ')),
];
/**
 * Values added under a version number without raising it, because every older copy of the app that
 * saves that number reads them without losing anything written, so its saving over them is safe (and
 * raising the number would make those copies show "Your board couldn't be loaded"). Only with the
 * owner's say, and each needs a test of what an older copy does with it.
 * - 'hr', the Journal's divider (owner decision 2026-10-31): an older copy reads a line of a kind it
 *   doesn't know as a plain line with its words, and a divider's words are always `---`, its plain
 *   text. So it shows `---` and keeps the note's other formatting; if it saves, the divider becomes
 *   the words `---` (richText.test.ts, "an older app ...").
 * - Sizes in px on a whole text box, 10 to 36 (the size box, owner request 2026-11-19; owner answer: "Old app
 *   versions: accepted ... An older app version drops them to normal, and the owner reloads devices"): an
 *   older copy reads a number it doesn't know as the usual size and keeps the box's words, bold, italic and
 *   font; if it saves, only the size is lost (textStyle.test.ts, "an older app ...").
 */
const READ_SAFELY: Record<number, Record<string, readonly string[]>> = { 4: { 'rich type': ['hr'] }, 6: { size: ['10-36'] } };
/**
 * Size range widened under version 7 from 10-36 to 8-72 (owner request 2026-12-13, Google Docs-style range):
 * an older v7 copy keeps sizes 10-36 (including odd numbers) and drops only sizes outside 10-36 (8, 9, 48, 60, 72)
 * to the usual size while keeping all words and other formatting, same trade-off accepted on 2026-11-19.
 */
const READ_SAFELY_SIZE_RANGE: Record<number, string> = { 7: '10-36' };
/**
 * Checklist item fields added under a version number without raising it, on the same terms as READ_SAFELY.
 * - `folded` on a checklist item (owner request, 2026-11-09; no bump, the worker's recommended call, put
 *   to the owner in the pull request): an older copy reads an item field it doesn't know by leaving it out
 *   and keeps the item, its words, tick, look and sub-items. So it shows the sub-items open; if it saves,
 *   only the fold is lost (fold.test.ts, "an older app ...").
 */
const READ_SAFELY_ITEM_FIELDS: Record<number, readonly string[]> = { 4: ['folded'] };
/**
 * Note fields added under a version number without raising it, on the same terms as READ_SAFELY.
 * - `general` on a Journal general note (owner request, 2026-11-10; no bump, the worker's recommended
 *   call, put to the owner in the pull request): an older copy leaves the field out and keeps the note
 *   and its words, as an ordinary note on the Journal board; the one still named "General notes" is
 *   its general notes again (journal.test.ts, "an older app ...").
 */
const READ_SAFELY_NOTE_FIELDS: Record<number, readonly string[]> = { 4: ['general'] };
/**
 * Journal line fields added under a version number without raising it, on the same terms as READ_SAFELY.
 * - `paren` on a numbered item, the 1) style typed as "1) " (owner request 2026-11-21; no bump, owner
 *   decision 2026-11-21, "Keep it simple"): an older copy leaves the field out, so the
 *   note's formatting no longer matches its text ("1) "), and it shows the note as that plain text, every
 *   word kept; if it saves the note, only the formatting of that note is lost (richTextTypedLists.test.ts,
 *   "an older app ...").
 */
const READ_SAFELY_RICH_FIELDS: Record<number, readonly string[]> = { 6: ['paren'] };

/**
 * Card and container fields added under a version number without raising it, on the same terms as READ_SAFELY.
 * - `locked` on a card or container (owner request, 2027-01-02, "lock a card in place"; no bump: the
 *   coordinator's pick under the owner's "decide yourself"): an older copy leaves the field out and keeps
 *   the block whole. So it lets it move; if it saves, only the lock is lost (lock.test.ts, "an older app ...").
 */
const READ_SAFELY_BLOCK_FIELDS: Record<number, readonly string[]> = { 9: ['locked'] };

describe('the saved version number goes up whenever the saved shape changes (review 137-A M1)', () => {
  it('the shape matches the one recorded for WORKSPACE_VERSION', () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const trashedCard: Required<TrashedCard> = { boardId: 'home', card: { ...boardCard, boardId: 'gone' }, columnId: 'c1', index: 0 };
    const trashed: Required<TrashedBoard> = { board, deletedAt: now - 1000, cards: [trashedCard] };
    const shape = shapeOf(
      serializeWorkspace({ home: 'home', boards: { home: board }, trash: { gone: trashed } }, now),
      READ_SAFELY[WORKSPACE_VERSION],
      READ_SAFELY_ITEM_FIELDS[WORKSPACE_VERSION],
      READ_SAFELY_NOTE_FIELDS[WORKSPACE_VERSION],
      READ_SAFELY_RICH_FIELDS[WORKSPACE_VERSION],
      READ_SAFELY_SIZE_RANGE[WORKSPACE_VERSION],
      READ_SAFELY_BLOCK_FIELDS[WORKSPACE_VERSION],
    );
    expect(shape, 'The saved shape changed: raise WORKSPACE_VERSION and record the new shape under it').toEqual(SAVED_SHAPES[WORKSPACE_VERSION]);
  });

  it('each recorded version has a shape of its own', () => {
    const shapes = Object.values(SAVED_SHAPES).map((s) => JSON.stringify(s));
    expect(new Set(shapes).size).toBe(shapes.length);
  });
});
