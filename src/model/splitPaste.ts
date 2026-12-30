import { IMPORT_MAX_CARDS } from './importFile';

// Plain-text paste on empty canvas (Wave 1): drop as 1 note card, and when the text has 2+ lines
// (up to IMPORT_MAX_CARDS), offer a quiet pill to split those lines into separate note cards in one undo step.

/** Dangerous URI schemes (colon immediately followed by a non-space) that must never become a card. */
const DANGEROUS_SCHEME = /^(?:javascript|data|vbscript|file|blob):\S/i;

/** Leading simple bullet or numbered-list marker stripped when splitting lines into cards. */
const LIST_MARKER = /^(?:[-*+•–]|\d{1,3}[.)])(?:\s+|$)/;

/** Whether `text` is safe, non-empty plain text suitable for pasting onto the board as a note card. */
export function isSafePlainPaste(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && !DANGEROUS_SCHEME.test(trimmed);
}

/**
 * Splits pasted plain text into non-empty lines, trimming whitespace and stripping simple leading
 * list markers ("- ", "* ", "• ", "1. ", "2) "). Returns [] when there are more than IMPORT_MAX_CARDS
 * non-empty lines so splitting never silently drops overflow lines.
 */
export function splitLinesForPaste(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const cleaned = raw.trim().replace(LIST_MARKER, '').trim();
    if (!cleaned) continue;
    out.push(cleaned);
    if (out.length > IMPORT_MAX_CARDS) return [];
  }
  return out;
}
