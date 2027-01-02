import { plainOf, type Block, type Pos, type Rich } from './richText';

// Journal templates (owner request, 2027-01-02): a few headings to write under, put into today's page with one press.
// The person's own are notes on the Journal board (see journalTemplates in journal.ts); these two come with the app.

const empty: Block = { type: 'p', runs: [] };
/** A bold heading with an empty line under it to write on, as the summary's heading looks; then a gap. */
const ask = (heading: string, type: 'p' | 'bullet' | 'number' = 'p'): Block[] => [{ type: 'p', runs: [{ text: heading, b: true }] }, { type, runs: [] }, empty];

export const STARTERS: readonly { name: string; rich: Rich }[] = [
  { name: 'Morning check-in', rich: [...ask('How am I this morning?'), ...ask('Top 3 for today', 'number'), ...ask('One thing to look forward to').slice(0, -1)] },
  { name: 'Weekly review', rich: [...ask('What went well this week', 'bullet'), ...ask('What got in the way', 'bullet'), ...ask('What I can drop or hand over', 'bullet'), ...ask('Top 3 for next week', 'number').slice(0, -1)] },
];

const isBlank = (b: Block) => b.type !== 'hr' && !plainText(b);
const plainText = (b: Block) => b.runs.map((r) => r.text).join('').trim();

/** `template` put under what is written in `existing`, after one empty line, and where to start writing: its first empty line, else its end. */
export function insertTemplate(existing: Rich, template: Rich): { rich: Rich; at: Pos } {
  const last = existing[existing.length - 1];
  if (!plainOf(template).trim()) return { rich: existing, at: { b: existing.length - 1, o: last.runs.reduce((n, r) => n + r.text.length, 0) } };
  const before = !plainOf(existing).trim() ? [] : last?.type === 'p' && isBlank(last) ? existing : [...existing, empty];
  const gap = template.findIndex(isBlank);
  const b = before.length + (gap < 0 ? template.length - 1 : gap);
  const rich = [...before, ...template];
  return { rich, at: { b, o: gap < 0 ? rich[b].runs.reduce((n, r) => n + r.text.length, 0) : 0 } };
}
