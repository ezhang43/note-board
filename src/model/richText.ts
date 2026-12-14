import { DIVIDER, journalBody } from './journal';

// Rich text in Journal notes only (owner request, 2026-10-19). A small typed format of our own,
// kept in `NoteCard.rich` beside the note's plain text. The plain text stays the truth for every
// other part of the app (search, export, copy, the board card, sync merges): the formatting is
// only used while its plain text still matches the note's (see `journalRich`).

export type BlockType = 'p' | 'h1' | 'h2' | 'bullet' | 'number' | 'hr';
/**
 * A size in px, from SIZE_STEPS' first to its last (the size box, owner pick 2026-10-30). 'small' and
 * 'large' are the words saved before it: still read, and shown as they always were.
 */
export type RunSize = 'small' | 'large' | number;
export type RunFont = 'serif' | 'rounded' | 'hand' | 'mono';
export type Highlight = 'yellow' | 'green' | 'blue' | 'pink';

/** A stretch of text with one look. Marks are left out when off. */
export interface Run {
  text: string;
  b?: true;
  i?: true;
  u?: true;
  s?: true;
  size?: RunSize;
  font?: RunFont;
  hl?: Highlight;
}
/**
 * One line: a paragraph, a heading, a list item or a divider. `indent` (1 to 4) only on list items.
 * `paren` only on numbered items: the 1) style, typed as "1) " (owner request 2026-11-21); without it, 1.
 */
export interface Block {
  type: BlockType;
  indent?: number;
  paren?: true;
  runs: Run[];
}
export type Rich = Block[];

/** A place in the text: block number and letter offset in it. */
export interface Pos {
  b: number;
  o: number;
}
export interface Sel {
  start: Pos;
  end: Pos;
}
/** The result of an edit: the new text and where the caret goes. */
export interface Edit {
  rich: Rich;
  at: Pos;
}
export type Toggle = 'b' | 'i' | 'u' | 's';
export type Marks = Omit<Run, 'text'>;
/** What the toolbar shows for a selection. */
export interface Look {
  type: BlockType;
  b: boolean;
  i: boolean;
  u: boolean;
  s: boolean;
  size?: RunSize;
  font?: RunFont;
  hl?: Highlight;
  /** Size, font or highlight that differ across the selection (the menus show "Mixed"). */
  mixed?: ('size' | 'font' | 'hl')[];
}

/** What typed on an empty plain line, then Enter, makes a divider. Not `DIVIDER`: that is the divider's saved plain text, and a typed `---` is words. */
const DIVIDER_TYPED = '--';
const TYPES: BlockType[] = ['p', 'h1', 'h2', 'bullet', 'number', 'hr'];
/** The sizes in the size box's list, in px (Google Docs-style range, widened 2026-12-13). */
export const SIZE_STEPS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
export const MIN_SIZE = SIZE_STEPS[0];
export const MAX_SIZE = SIZE_STEPS[SIZE_STEPS.length - 1];
/** The Journal's normal text, in px (owner request 2026-11-11; 16 before). */
export const NORMAL_SIZE = 14;
/** What a heading's own size counts as in the size box: still 16, so headings and their sized words look as before. */
export const HEADING_SIZE = 16;
/** The old Small and Large were 0.85em and 1.3em of the 16px text they were made in. */
const OLD_SIZES: Record<string, number> = { small: 13.6, large: 20.8 };
const RUN_FONTS: RunFont[] = ['serif', 'rounded', 'hand', 'mono'];
export const HIGHLIGHTS: Highlight[] = ['yellow', 'green', 'blue', 'pink'];
export const MAX_INDENT = 4;
const MAX_BLOCKS = 20000;
const MAX_RUNS = 2000;
const MARK_KEYS = ['b', 'i', 'u', 's', 'size', 'font', 'hl'] as const;

export const isList = (t: BlockType) => t === 'bullet' || t === 'number';
const isHr = (blk: Block | undefined) => blk?.type === 'hr';

// ---- small helpers ----

const len = (blk: Block) => blk.runs.reduce((n, r) => n + r.text.length, 0);
const marksOf = (r: Run): Marks => {
  const m: Marks = {};
  for (const k of MARK_KEYS) if (r[k] !== undefined) (m as Record<string, unknown>)[k] = r[k];
  return m;
};
const sameMarks = (a: Run, b: Run) => MARK_KEYS.every((k) => a[k] === b[k]);

/** Joins neighbouring runs with the same look and drops empty ones. */
function norm(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (last && sameMarks(last, r)) out[out.length - 1] = { ...last, text: last.text + r.text };
    else out.push({ ...r });
  }
  return out;
}

/** The runs between two letter offsets. */
function slice(runs: Run[], from: number, to = Infinity): Run[] {
  const out: Run[] = [];
  let pos = 0;
  for (const r of runs) {
    const a = Math.max(from, pos);
    const z = Math.min(to, pos + r.text.length);
    if (z > a) out.push({ ...r, text: r.text.slice(a - pos, z - pos) });
    pos += r.text.length;
  }
  return out;
}

/** A block with the given type, dropping `indent` and `paren` where they do not belong. */
function block(type: BlockType, indent: number | undefined, runs: Run[], paren?: boolean): Block {
  if (type === 'hr') return { type, runs: [{ text: DIVIDER }] }; // its words and looks are never its own
  const n = isList(type) ? Math.min(MAX_INDENT, Math.max(0, indent ?? 0)) : 0;
  return { type, ...(n ? { indent: n } : {}), ...(paren && type === 'number' ? { paren: true as const } : {}), runs: norm(runs) };
}
/** The same kind of line (type, indent and number style) with other runs. */
const withRuns = (blk: Block, runs: Run[]) => block(blk.type, blk.indent, runs, blk.paren);
/** The same kind of line with another indent. */
const withIndent = (blk: Block, indent: number) => block(blk.type, indent, blk.runs, blk.paren);

/** Start before end. */
function ordered(sel: Sel): Sel {
  const { start, end } = sel;
  return start.b < end.b || (start.b === end.b && start.o <= end.o) ? sel : { start: end, end: start };
}

/** Applies `fn` to the runs inside the selection, block by block. */
function mapSel(rich: Rich, sel: Sel, fn: (r: Run, type: BlockType) => Run): Rich {
  const { start, end } = ordered(sel);
  return rich.map((blk, b) => {
    if (b < start.b || b > end.b) return blk;
    const from = b === start.b ? start.o : 0;
    const to = b === end.b ? end.o : Infinity;
    return withRuns(blk, [...slice(blk.runs, 0, from), ...slice(blk.runs, from, to).map((r) => fn(r, blk.type)), ...slice(blk.runs, to)]);
  });
}

/** The runs inside the selection (each block's share), each with its block's type. */
function selRuns(rich: Rich, sel: Sel): { run: Run; type: BlockType }[] {
  const { start, end } = ordered(sel);
  const out: { run: Run; type: BlockType }[] = [];
  for (let b = start.b; b <= end.b && b < rich.length; b++) {
    if (isHr(rich[b])) continue; // a divider has no look of its own
    for (const run of slice(rich[b].runs, b === start.b ? start.o : 0, b === end.b ? end.o : Infinity)) out.push({ run, type: rich[b].type });
  }
  return out;
}

// ---- plain text ----

/** Plain text as one paragraph a line. Splits on '\n' only, so '\r' is kept and comes back exactly. */
export function fromPlain(text: string): Rich {
  return text.split('\n').map((line) => block('p', 0, [{ text: line }]));
}

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
function roman(n: number): string {
  let out = '';
  for (const [v, s] of ROMAN) for (; n >= v; n -= v) out += s;
  return out;
}
/** a, b, … z, aa, ab, … as in a spreadsheet's columns. */
function letters(n: number): string {
  let out = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(97 + ((n - 1) % 26)) + out;
  return out;
}

/**
 * The marker of numbered item `n` at an indent level, as in Google Docs (owner request 2026-11-21):
 * 1. at the top, a. one level in, i. the next, then 1. again; `paren` puts ) in place of the dot.
 */
export function listMarker(n: number, indent: number, paren = false): string {
  const level = indent % 3;
  return (level === 0 ? String(n) : level === 1 ? letters(n) : roman(n)) + (paren ? ')' : '.');
}

/**
 * The plain text of the formatting, as search, export, copy and the board card see it. `old`: as the app
 * wrote it before 2026-11-21, every level numbered 1. 2. 3., for notes saved then (see `journalRich`).
 */
export function plainOf(rich: Rich, old = false): string {
  const counts: number[] = [];
  return rich
    .map((blk) => {
      const text = blk.runs.map((r) => r.text).join('');
      const indent = blk.indent ?? 0;
      if (!isList(blk.type)) {
        counts.length = 0;
        return text;
      }
      counts.length = Math.min(counts.length, indent + 1);
      while (counts.length < indent + 1) counts.push(0);
      let marker = '• ';
      if (blk.type === 'number') marker = old ? `${++counts[indent]}. ` : `${listMarker(++counts[indent], indent, blk.paren)} `;
      else counts[indent] = 0;
      return '  '.repeat(indent) + marker + text;
    })
    .join('\n');
}

/** The number shown before each numbered item ('' for anything else), as `plainOf` counts them. */
export function numbers(rich: Rich): string[] {
  return plainOf(rich)
    .split('\n')
    .map((line, b) => (rich[b]?.type === 'number' ? line.trim().split(' ')[0] : ''));
}

/** False when loading would cut the formatting short (`parseRich`'s caps), so it is not saved at all. */
export function withinLimits(rich: Rich): boolean {
  return rich.length <= MAX_BLOCKS && rich.every((blk) => blk.runs.length <= MAX_RUNS);
}

/** True when anything differs from plain text, so a plain note keeps the old saved shape. */
export function hasFormatting(rich: Rich): boolean {
  return rich.some((blk) => blk.type !== 'p' || blk.runs.some((r) => MARK_KEYS.some((k) => r[k] !== undefined)));
}

/** A Journal note's body to show: its saved formatting while that still matches its text, else the text, plain. */
export function journalRich(text: string, rich: Rich | undefined): Rich {
  const body = journalBody(text);
  // A note saved before the lettered levels (2026-11-21) still has 1. 2. under its numbers: its formatting
  // is kept, shown with the letters, and the text is written with them at the next edit.
  return rich && rich.length && (plainOf(rich) === body || plainOf(rich, true) === body) ? rich : fromPlain(body);
}

/** The plain text of a selection, without list markers (for copy and cut). */
export function plainOfSel(rich: Rich, sel: Sel): string {
  const { start, end } = edges(rich, sel);
  const lines: string[] = [];
  for (let b = start.b; b <= end.b && b < rich.length; b++) {
    lines.push(isHr(rich[b]) ? DIVIDER : slice(rich[b].runs, b === start.b ? start.o : 0, b === end.b ? end.o : Infinity).map((r) => r.text).join(''));
  }
  return lines.join('\n');
}

/**
 * The lines of a selection with their looks, for copy and cut (rich paste, owner request 2026-11-01). The
 * first line keeps its kind and indent only when the selection starts at its start (words from the middle
 * of a list item are plain words), and one line of words inside a line is plain unless it is selected whole.
 */
export function sliceSel(rich: Rich, sel: Sel): Rich {
  const { start, end } = edges(rich, sel);
  const out: Rich = [];
  for (let b = start.b; b <= end.b && b < rich.length; b++) {
    const blk = rich[b];
    if (isHr(blk)) {
      out.push(block('hr', 0, []));
      continue;
    }
    const from = b === start.b ? start.o : 0;
    const to = b === end.b ? end.o : Infinity;
    const keepsKind = b !== start.b || (from === 0 && (start.b !== end.b || to >= len(blk)));
    out.push(keepsKind ? withRuns(blk, slice(blk.runs, from, to)) : block('p', 0, slice(blk.runs, from, to)));
  }
  return out;
}

// ---- checking saved or imported formatting (it is untrusted) ----

const pick = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined => (allowed.includes(v as T) ? (v as T) : undefined);

function parseRun(v: unknown): Run | null {
  if (typeof v !== 'object' || v === null || typeof (v as Run).text !== 'string') return null;
  const r = v as Record<string, unknown>;
  const out: Run = { text: (r.text as string).replace(/\n/g, ' ') };
  if (r.b === true) out.b = true;
  if (r.i === true) out.i = true;
  if (r.u === true) out.u = true;
  if (r.s === true) out.s = true;
  const size = r.size;
  // Every size in range is kept as saved, 14 and 16 included: each line draws it at its own px (sizeEm).
  if (typeof size === 'number' ? size >= MIN_SIZE && size <= MAX_SIZE : size === 'small' || size === 'large') out.size = size as RunSize;
  const font = pick(r.font, RUN_FONTS);
  if (font) out.font = font;
  const hl = pick(r.hl, HIGHLIGHTS);
  if (hl) out.hl = hl;
  return out;
}

/** Saved formatting, keeping only known blocks and marks; undefined for anything that is not a list of blocks. */
export function parseRich(v: unknown): Rich | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Rich = [];
  for (const x of v) {
    if (out.length >= MAX_BLOCKS) break;
    if (typeof x !== 'object' || x === null) continue;
    const o = x as Record<string, unknown>;
    const runs = Array.isArray(o.runs) ? o.runs.slice(0, MAX_RUNS).map(parseRun).filter((r): r is Run => r !== null) : [];
    const indent = typeof o.indent === 'number' && Number.isFinite(o.indent) ? Math.round(o.indent) : 0;
    out.push(block(pick(o.type, TYPES) ?? 'p', indent, runs, o.paren === true));
  }
  return out.length ? out : undefined;
}

// ---- editing ----

/** Removes the selected text; the first block keeps its kind. A divider in it goes whole. */
export function deleteSel(rich: Rich, sel: Sel): Edit {
  const { start, end } = edges(rich, sel);
  const first = rich[start.b];
  const last = rich[end.b];
  // A divider the selection reaches into goes whole: none of its hidden --- is kept.
  const tail = isHr(last) ? [] : slice(last.runs, end.o);
  let joined = withRuns(first, [...slice(first.runs, 0, start.o), ...tail]);
  if (isHr(first)) {
    if (start.b === end.b && start.o === end.o) return { rich, at: start };
    // The divider at the start goes. The last line's words left keep its kind; with none left (select
    // all), a plain line, as the divider has no kind words can take (check of #226).
    joined = tail.length ? withRuns(last, tail) : block('p', 0, []);
  }
  return { rich: [...rich.slice(0, start.b), joined, ...rich.slice(end.b + 1)], at: start };
}

/** A selection, in order, that starts after a divider it starts just after and ends before one it ends just before. */
function edges(rich: Rich, sel: Sel): Sel {
  let { start, end } = ordered(sel);
  if (isHr(rich[start.b]) && start.o > 0 && start.b < end.b) start = { b: start.b + 1, o: 0 };
  if (isHr(rich[end.b]) && end.o === 0 && end.b > start.b) end = { b: end.b - 1, o: len(rich[end.b - 1]) };
  return { start, end };
}

/** A cursor on a divider moves beside it: from just before it to the end of the line above, from just after it to the start of the line below, where there is one. */
export function offHr(rich: Rich, p: Pos): Pos {
  if (!isHr(rich[p.b])) return p;
  if (p.o === 0 && p.b > 0) return { b: p.b - 1, o: len(rich[p.b - 1]) };
  if (p.o > 0 && p.b < rich.length - 1) return { b: p.b + 1, o: 0 };
  return p;
}

/** A place on a divider moves to a new empty line before it (at its start) or after it, so no words go into it. */
function offDivider(rich: Rich, p: Pos): Edit {
  if (!isHr(rich[p.b])) return { rich, at: p };
  const b = p.o === 0 ? p.b : p.b + 1;
  return { rich: [...rich.slice(0, b), block('p', 0, []), ...rich.slice(b)], at: { b, o: 0 } };
}

/**
 * The Divider button: a divider after the line, and the cursor on a new empty line below it. An empty
 * line (a heading too) becomes the divider; an empty list item keeps its bullet. Next to a divider with
 * no line on that side, no second one is stacked on it: the cursor just goes to a new line below it.
 */
export function insertDivider(rich: Rich, sel: Sel): Edit {
  const cleared = deleteSel(rich, sel);
  const { b } = offHr(cleared.rich, cleared.at);
  const blk = cleared.rich[b];
  if (isHr(blk)) return offDivider(cleared.rich, { b, o: 1 });
  const at = !isList(blk.type) && len(blk) === 0 ? b : b + 1;
  return { rich: [...cleared.rich.slice(0, at), block('hr', 0, []), block('p', 0, []), ...cleared.rich.slice(b + 1)], at: { b: at + 1, o: 0 } };
}

/** The look new typing takes at a place: the letter before it, or the first letter of an empty start. */
function marksBefore(blk: Block, o: number): Marks {
  const r = o > 0 ? slice(blk.runs, o - 1, o)[0] : blk.runs[0];
  return r ? marksOf(r) : {};
}

/** Types or pastes text over the selection. New lines make new blocks of the same kind. */
export function insertText(rich: Rich, sel: Sel, text: string, marks?: Marks): Edit {
  const deleted = deleteSel(rich, sel);
  const cleared = offDivider(deleted.rich, offHr(deleted.rich, deleted.at));
  const { b, o } = cleared.at;
  const blk = cleared.rich[b];
  const look = marks ?? marksBefore(blk, o);
  const lines = text.split('\n');
  const before = slice(blk.runs, 0, o);
  const after = slice(blk.runs, o);
  const made = lines.map((line, n) =>
    withRuns(blk, [...(n === 0 ? before : []), { ...look, text: line }, ...(n === lines.length - 1 ? after : [])]),
  );
  const lastLen = (lines.length === 1 ? o : 0) + lines[lines.length - 1].length;
  return { rich: [...cleared.rich.slice(0, b), ...made, ...cleared.rich.slice(b + 1)], at: { b: b + lines.length - 1, o: lastLen } };
}

/**
 * Pastes lines copied from a Journal note (or turned from copied checklist items) over the selection, keeping
 * their kinds, indents and looks (owner request 2026-11-01). One line of words goes inside the line at the caret
 * (onto an empty plain line it also brings its kind). Several lines: the first joins the words before the caret
 * (or, with nothing before it, brings its own kind), the last joins the words after it, and the lines between come
 * whole. Dividers stay dividers, and the caret never ends on one. The caret goes to the end of the pasted words.
 */
export function insertRich(rich: Rich, sel: Sel, pasted: Rich): Edit {
  const deleted = deleteSel(rich, sel);
  const cleared = offDivider(deleted.rich, offHr(deleted.rich, deleted.at));
  const { b, o } = cleared.at;
  const blk = cleared.rich[b];
  const before = slice(blk.runs, 0, o);
  const after = slice(blk.runs, o);
  const rest = (made: Block[], at: Pos): Edit => ({ rich: [...cleared.rich.slice(0, b), ...made, ...cleared.rich.slice(b + 1)], at });
  if (!pasted.length) return cleared;
  const [first, ...others] = pasted;
  // Words of one line, inside the line at the caret.
  if (!others.length && !isHr(first)) {
    const bare = blk.type === 'p' && len(blk) === 0;
    const at = { b, o: o + len(first) };
    return rest([bare ? withRuns(first, first.runs) : withRuns(blk, [...before, ...first.runs, ...after])], at);
  }
  const made: Block[] = [];
  // The first line: joined to the words before the caret, or its own when it is a divider or the caret is at a line's start.
  if (isHr(first)) {
    if (before.length) made.push(withRuns(blk, before));
    made.push(block('hr', 0, []));
  } else {
    made.push(!before.length && first.type !== 'p' ? withRuns(first, first.runs) : withRuns(blk, [...before, ...first.runs]));
  }
  // The lines between come whole; the last joins the words after the caret.
  const last = others[others.length - 1];
  if (!last) return finishAfterDivider(cleared.rich, b, made, blk, after);
  for (const m of others.slice(0, -1)) made.push(isHr(m) ? block('hr', 0, []) : withRuns(m, m.runs));
  if (isHr(last)) {
    made.push(block('hr', 0, []));
    made.push(after.length ? withRuns(blk, after) : block('p', 0, []));
    return rest(made, { b: b + made.length - 1, o: 0 });
  }
  made.push(withRuns(last, [...last.runs, ...after]));
  return rest(made, { b: b + made.length - 1, o: len(last) });
}

/** A paste that is only a divider: it, then the words after the caret (or an empty line) for the caret. */
function finishAfterDivider(rich: Rich, b: number, made: Block[], blk: Block, after: Run[]): Edit {
  const lines = [...made, after.length ? withRuns(blk, after) : block('p', 0, [])];
  return { rich: [...rich.slice(0, b), ...lines, ...rich.slice(b + 1)], at: { b: b + lines.length - 1, o: 0 } };
}

/**
 * Enter: splits the block. A list continues; an empty list item ends the list; after a heading comes a paragraph.
 * `marks`: the look chosen for the next letters at the caret, if any. `look`: when the new line starts
 * empty, the size its first letters take, kept from the caret (owner, 2026-10-30; only the size carries).
 */
export function splitAt(rich: Rich, sel: Sel, marks?: Marks): Edit & { look?: Marks } {
  const cleared = deleteSel(rich, sel);
  const { b, o } = cleared.at;
  const blk = cleared.rich[b];
  if (isHr(blk)) return offDivider(cleared.rich, cleared.at);
  const out = [...cleared.rich];
  // -- typed on an otherwise empty plain line, then Enter: the line becomes a divider (owner decision 2026-10-31, typed ---;
  // owner request 2026-11-11, typed --). A plain --- line, typed or written before, is words: it is the same line as a typed one.
  if (blk.type === 'p' && o === DIVIDER_TYPED.length && plainOf([blk]) === DIVIDER_TYPED) {
    out.splice(b, 1, block('hr', 0, []), block('p', 0, []));
    return { rich: out, at: { b: b + 1, o: 0 } };
  }
  const size = (marks ?? marksBefore(blk, o)).size;
  const look = size === undefined ? {} : { look: { size } };
  if (isList(blk.type) && len(blk) === 0) {
    out[b] = block('p', 0, []);
    return { rich: out, at: { b, o: 0 }, ...look };
  }
  const atEnd = o >= len(blk);
  const nextType = atEnd && (blk.type === 'h1' || blk.type === 'h2') ? 'p' : blk.type;
  out.splice(b, 1, withRuns(blk, slice(blk.runs, 0, o)), block(nextType, blk.indent, slice(blk.runs, o), blk.paren));
  return { rich: out, at: { b: b + 1, o: 0 }, ...(atEnd ? look : {}) };
}

/** Takes out the divider at `b`; the cursor goes to the end of the line above, or else the start of the next. */
function dropDivider(rich: Rich, b: number, up: boolean): Edit {
  const out = rich.length > 1 ? [...rich.slice(0, b), ...rich.slice(b + 1)] : [block('p', 0, [])];
  if (up && b > 0) return { rich: out, at: { b: b - 1, o: len(out[b - 1]) } };
  return b < out.length ? { rich: out, at: { b, o: 0 } } : { rich: out, at: { b: b - 1, o: len(out[b - 1]) } };
}

/**
 * Backspace at the start of a block: a list item outdents, then becomes a paragraph; after a divider,
 * the divider goes (like one letter); otherwise it joins the line above. On a divider, it goes.
 */
export function joinBackward(rich: Rich, b: number): Edit {
  const blk = rich[b];
  const out = [...rich];
  if (isHr(blk)) return dropDivider(rich, b, true);
  if (isList(blk.type)) {
    out[b] = blk.indent ? withIndent(blk, blk.indent - 1) : block('p', 0, blk.runs);
    return { rich: out, at: { b, o: 0 } };
  }
  if (b === 0) return { rich, at: { b, o: 0 } };
  if (isHr(rich[b - 1])) return dropDivider(rich, b - 1, false);
  const above = rich[b - 1];
  out.splice(b - 1, 2, withRuns(above, [...above.runs, ...blk.runs]));
  return { rich: out, at: { b: b - 1, o: len(above) } };
}

/** Delete at the end of a block: joins the next one onto it, or takes out the divider after it. On a divider, it goes. */
export function joinForward(rich: Rich, b: number): Edit {
  const blk = rich[b];
  if (isHr(blk)) return dropDivider(rich, b, false);
  if (b >= rich.length - 1) return { rich, at: { b, o: len(blk) } };
  if (isHr(rich[b + 1])) return { ...dropDivider(rich, b + 1, true), at: { b, o: len(blk) } };
  const out = [...rich];
  out.splice(b, 2, withRuns(blk, [...blk.runs, ...rich[b + 1].runs]));
  return { rich: out, at: { b, o: len(blk) } };
}

/** Tab / Shift+Tab: indents or outdents the list items in blocks b0..b1 (0 to 4 levels). */
export function indentBlocks(rich: Rich, b0: number, b1: number, dir: 1 | -1): Rich {
  return rich.map((blk, b) => (b >= b0 && b <= b1 && isList(blk.type) ? withIndent(blk, (blk.indent ?? 0) + dir) : blk));
}

// ---- formatting ----

/** The look of a selection: a mark is on when all of it has it; size, font and highlight when all share one. */
export function marksAt(rich: Rich, sel: Sel): Look {
  const s = ordered(sel);
  const type = rich[s.start.b]?.type ?? 'p';
  const collapsed = s.start.b === s.end.b && s.start.o === s.end.o;
  const typed = collapsed ? [{ run: { text: 'x', ...marksBefore(rich[s.start.b] ?? block('p', 0, []), s.start.o) }, type }] : selRuns(rich, s);
  const runs = typed.map((t) => t.run);
  const all = (k: (typeof MARK_KEYS)[number]) => (runs.length && runs.every((r) => r[k] === runs[0][k]) ? runs[0][k] : undefined);
  const out: Look = { type, b: !!all('b'), i: !!all('i'), u: !!all('u'), s: !!all('s') };
  // Size by the px on screen, not by the saved mark: plain and a saved 14 are both 14px in a normal line, a
  // plain heading is 16px, the old Small 13.6px. When all share one, it is the first run's mark (none when that
  // is its line's plain size). The box reads it with the selection's first line type, so when the first run
  // sits on a line of another plain size (a selection from the end of a heading), it is given as its px.
  const shown = typed.map((t) => sizePx(t.run.size, t.type));
  const sizeMixed = shown.some((px) => px !== shown[0]);
  if (shown.length && !sizeMixed) {
    const first = typed[0];
    const size = shown[0] !== plainSize(first.type) ? first.run.size : plainSize(first.type) !== plainSize(type) ? shown[0] : undefined;
    if (size !== undefined) out.size = size;
  }
  const font = all('font') as RunFont | undefined;
  const hl = all('hl') as Highlight | undefined;
  if (font) out.font = font;
  if (hl) out.hl = hl;
  const mixed = [...(sizeMixed ? ['size' as const] : []), ...(['font', 'hl'] as const).filter((k) => runs.some((r) => r[k] !== runs[0][k]))];
  if (mixed.length) out.mixed = mixed;
  return out;
}

/** Look as Marks (only what is on), for typing with a look chosen before any letter is typed. */
export function marksOfLook(look: Look): Marks {
  const m: Marks = {};
  for (const k of ['b', 'i', 'u', 's'] as const) if (look[k]) m[k] = true;
  if (look.size) m.size = look.size;
  if (look.font) m.font = look.font;
  if (look.hl) m.hl = look.hl;
  return m;
}

/** Bold, italic, underline or strikethrough on the selection: on for all, unless all have it, then off. */
export function toggleMark(rich: Rich, sel: Sel, mark: Toggle): Rich {
  const on = !marksAt(rich, sel)[mark];
  return mapSel(rich, sel, (r) => {
    const next = { ...r };
    if (on) next[mark] = true;
    else delete next[mark];
    return next;
  });
}

/** Size, font or highlight on the selection; undefined takes it off. */
export function setMark<K extends 'size' | 'font' | 'hl'>(rich: Rich, sel: Sel, mark: K, value: Run[K] | undefined): Rich {
  return mapSel(rich, sel, (r) => {
    const next = { ...r };
    if (value === undefined) delete next[mark];
    else next[mark] = value;
    return next;
  });
}

// ---- the size box ----

/** What plain text counts as in the size box on a line of this kind: 14 in a normal line, 16 in a heading. */
export const plainSize = (type: BlockType): number => (type === 'h1' || type === 'h2' ? HEADING_SIZE : NORMAL_SIZE);

/** A size in px, as the size box shows it on a line of this kind (no size is the line's plain size). */
export const sizePx = (size: RunSize | undefined, type: BlockType = 'p'): number => (size === undefined ? plainSize(type) : typeof size === 'number' ? size : OLD_SIZES[size]);

/** The mark for a size in px: the line's plain size is no mark, so plain text keeps its plain saved shape. */
export const sizeMark = (px: number, type: BlockType = 'p'): RunSize | undefined => (px === plainSize(type) ? undefined : px);

/**
 * How large a size draws, as a share of its line's own size: in a normal line (14px) the px it says, so a
 * word saved at 20 is still 20px; in a heading a share of 16, so headings' sized words look as they always did.
 */
export const sizeEm = (size: RunSize, type: BlockType): number => sizePx(size, type) / plainSize(type);

/** − and +: the next size in the list below or above, stopping at the ends. */
export function stepSize(size: RunSize | undefined, dir: 1 | -1, type: BlockType = 'p'): number {
  return nextSize(Math.round(sizePx(size, type)), dir); // from the number the box shows (Small shows 14)
}

/** The size box's − and + from a size in px: the next size in the list below or above, stopping at the ends. Also used by the whole-box format bar. */
export function nextSize(px: number, dir: 1 | -1): number {
  const next = dir > 0 ? SIZE_STEPS.find((s) => s > px) : [...SIZE_STEPS].reverse().find((s) => s < px);
  return next ?? (dir > 0 ? MAX_SIZE : MIN_SIZE);
}

/** Parses a size typed into the size box: whole px clamped to MIN_SIZE..MAX_SIZE, or null when not a valid number. */
export function parseTypedSize(raw: string): number | null {
  const s = raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(n)));
}

/** − and + on a selection: each part steps from its own size, as in Google Docs. */
export function stepSizes(rich: Rich, sel: Sel, dir: 1 | -1): Rich {
  return mapSel(rich, sel, (r, type) => withSize(r, sizeMark(stepSize(r.size, dir, type), type)));
}

/** A size picked from the list, on every line of the selection, each saved in its own line's plain form. */
export function setSize(rich: Rich, sel: Sel, px: number): Rich {
  return mapSel(rich, sel, (r, type) => withSize(r, sizeMark(px, type)));
}

function withSize(r: Run, size: RunSize | undefined): Run {
  const { size: _old, ...rest } = r;
  return size === undefined ? rest : { ...rest, size };
}

/** Normal, Heading 1 or Heading 2 (or a list kind) on blocks b0..b1. */
export function setBlockType(rich: Rich, b0: number, b1: number, type: BlockType): Rich {
  // A numbered item made numbered again keeps its style; any other line made numbered gets the 1. style.
  return rich.map((blk, b) => (b >= b0 && b <= b1 && !isHr(blk) ? block(type, blk.indent, blk.runs, type === blk.type && blk.paren) : blk));
}

/** The list buttons: make blocks b0..b1 that kind of list, or back to paragraphs when all already are (dividers stay). */
export function toggleList(rich: Rich, b0: number, b1: number, type: 'bullet' | 'number'): Rich {
  const all = rich.slice(b0, b1 + 1).every((blk) => blk.type === type || isHr(blk));
  return setBlockType(rich, b0, b1, all ? 'p' : type);
}

/** What typed at the very start of a plain line, then a space, starts a list (owner request 2026-11-21, as in Google Docs). */
const TYPED_LISTS = new Map<string, { type: 'bullet' | 'number'; paren?: boolean }>([
  ['1.', { type: 'number' }],
  ['1)', { type: 'number', paren: true }],
  ['-', { type: 'bullet' }],
  ['*', { type: 'bullet' }],
]);

/**
 * A space typed right after "1.", "1)", "-" or "*" at the very start of a plain line: `typed` is the line with
 * the space typed (the undo step it goes back to), `list` the line made a list item without those letters, the
 * cursor at its start. On a list item of another kind (bulleted, numbered, or the other numbered style) it
 * switches that item's kind and keeps its level, as in Google Docs (owner decision 2026-11-22). `look`: when the
 * item starts empty, the size the typed letters had, for its first letters (as Enter keeps it). Null for anything
 * else (mid-line, a heading, a list item of the same kind, other numbers, other keys).
 */
export function typedList(rich: Rich, sel: Sel, data: string): { typed: Edit; list: Edit; look?: Marks } | null {
  if (data !== ' ' || !samePlace(sel)) return null;
  const { b, o } = sel.start;
  const blk = rich[b];
  if (blk?.type !== 'p' && blk?.type !== 'bullet' && blk?.type !== 'number') return null;
  const kind = TYPED_LISTS.get(slice(blk.runs, 0, o).map((r) => r.text).join(''));
  if (!kind) return null;
  if (kind.type === blk.type && (kind.type === 'bullet' || !!kind.paren === !!blk.paren)) return null; // already that kind: words
  const out = [...rich];
  out[b] = block(kind.type, blk.indent, slice(blk.runs, o), kind.paren);
  const size = len(out[b]) ? undefined : marksBefore(blk, o).size;
  return { typed: insertText(rich, sel, ' '), list: { rich: out, at: { b, o: 0 } }, ...(size === undefined ? {} : { look: { size } }) };
}
const samePlace = (sel: Sel) => sel.start.b === sel.end.b && sel.start.o === sel.end.o;

const graphemes = new Intl.Segmenter();

/** Backspace (`back`) or Delete of one letter at the cursor; at a line's edge it joins lines, and next to a divider it takes the divider out. */
export function deleteChar(rich: Rich, p: Pos, back: boolean): Edit {
  if (isHr(rich[p.b])) {
    // Right after a divider Backspace takes it, right before it Delete does; the other key takes the
    // letter on its side, and does nothing where there is no line on that side (check of #226).
    const after = p.o > 0;
    if (back === after) return dropDivider(rich, p.b, !after); // the cursor stays on its side
    const b = after ? p.b + 1 : p.b - 1;
    if (b < 0 || b >= rich.length) return { rich, at: p };
    return deleteChar(rich, { b, o: after ? 0 : len(rich[b]) }, back);
  }
  const blk = rich[p.b];
  const text = blk.runs.map((r) => r.text).join('');
  if (back ? p.o === 0 : p.o >= text.length) return back ? joinBackward(rich, p.b) : joinForward(rich, p.b);
  // One letter as the reader sees it: a whole emoji, skin tone and flag included.
  const starts = Array.from(graphemes.segment(text), (g) => g.index);
  const q = { b: p.b, o: back ? starts.filter((i) => i < p.o).pop()! : (starts.find((i) => i > p.o) ?? text.length) };
  return deleteSel(rich, back ? { start: q, end: p } : { start: p, end: q });
}
