import { hrefOf } from './cards';

// Clickable links in text (owner request, 2026-10-05): web addresses typed into a note or a
// checklist item, shown as links under a note and opened by Ctrl+click.

export interface FoundLink {
  /** The address as written. */
  text: string;
  /** What it opens (https:// added to www. addresses). */
  href: string;
  start: number;
  end: number;
}

const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;

const PUNCTUATION = '.,;:!?\'’”';

/** Trailing punctuation isn't part of the address, nor a closing bracket without an opening one. Goes
 *  over the text once, so one very long "address" can't hold up the page. */
function trim(raw: string): string {
  let extra = 0; // closing brackets without an opening one
  for (const c of raw) extra += c === ')' ? 1 : c === '(' ? -1 : 0;
  let end = raw.length;
  for (; end > 0; end--) {
    const c = raw[end - 1];
    if (c === ')' && extra > 0) extra--;
    else if (!PUNCTUATION.includes(c)) break;
  }
  return raw.slice(0, end);
}

/** Every web address in `text`, in order, each address once. */
export function linksIn(text: string): FoundLink[] {
  const found: FoundLink[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(ADDRESS)) {
    const t = trim(m[0]);
    const href = hrefOf(t);
    if (!href || seen.has(href)) continue;
    seen.add(href);
    found.push({ text: t, href, start: m.index!, end: m.index! + t.length });
  }
  return found;
}

/** The address that the spot `at` in `text` falls in (for Ctrl+click), or null. */
export function linkAt(text: string, at: number): string | null {
  for (const m of text.matchAll(ADDRESS)) {
    const t = trim(m[0]);
    if (at >= m.index! && at <= m.index! + t.length) return hrefOf(t);
  }
  return null;
}
