import { describe, expect, it } from 'vitest';
import { IMPORT_MAX_CARDS } from './importFile';
import { isSafePlainPaste, splitLinesForPaste } from './splitPaste';

describe('isSafePlainPaste', () => {
  it('accepts ordinary single-line and multi-line text, including prose labels like Data: or File:', () => {
    expect(isSafePlainPaste('Call venue about catering')).toBe(true);
    expect(isSafePlainPaste('Buy milk\nWalk dog')).toBe(true);
    expect(isSafePlainPaste('  Hello world  ')).toBe(true);
    expect(isSafePlainPaste('Data: Q3 numbers')).toBe(true);
    expect(isSafePlainPaste('File: budget.xlsx\nOwner: Sam')).toBe(true);
  });

  it('rejects empty or whitespace-only text', () => {
    expect(isSafePlainPaste('')).toBe(false);
    expect(isSafePlainPaste('   \n\t  ')).toBe(false);
  });

  it('rejects dangerous URI schemes (security: javascript:, data:, vbscript:, file:, blob:)', () => {
    expect(isSafePlainPaste('javascript:alert(1)//x.png')).toBe(false);
    expect(isSafePlainPaste('  JAVASCRIPT:void(0)')).toBe(false);
    expect(isSafePlainPaste('data:image/png;base64,AAAA')).toBe(false);
    expect(isSafePlainPaste('vbscript:msgbox(1)')).toBe(false);
    expect(isSafePlainPaste('file:///etc/passwd')).toBe(false);
    expect(isSafePlainPaste('blob:https://example.com/123')).toBe(false);
  });
});

describe('splitLinesForPaste', () => {
  it('returns one trimmed line for single-line text', () => {
    expect(splitLinesForPaste('  Just one thought  ')).toEqual(['Just one thought']);
  });

  it('splits CRLF, LF and Unicode line breaks while skipping blank lines', () => {
    expect(splitLinesForPaste('First line\r\n\r\nSecond line\nThird line\u2028Fourth line')).toEqual([
      'First line',
      'Second line',
      'Third line',
      'Fourth line',
    ]);
  });

  it('strips simple leading list bullets and numbers while preserving negative numbers and ordinary text', () => {
    expect(splitLinesForPaste('- Book flights\n* Pack adapter\n• Download map\n1. Check in\n2) Go to gate\n-10 degrees')).toEqual([
      'Book flights',
      'Pack adapter',
      'Download map',
      'Check in',
      'Go to gate',
      '-10 degrees',
    ]);
  });

  it('drops lines that contain only a list marker', () => {
    expect(splitLinesForPaste('-\n* \nActual item\n1. ')).toEqual(['Actual item']);
  });

  it('refuses to split above IMPORT_MAX_CARDS so no lines are ever silently dropped', () => {
    const atCap = Array.from({ length: IMPORT_MAX_CARDS }, (_, i) => `Item ${i + 1}`).join('\n');
    expect(splitLinesForPaste(atCap)).toHaveLength(IMPORT_MAX_CARDS);
    const overCap = Array.from({ length: IMPORT_MAX_CARDS + 1 }, (_, i) => `Item ${i + 1}`).join('\n');
    expect(splitLinesForPaste(overCap)).toEqual([]);
  });
});
