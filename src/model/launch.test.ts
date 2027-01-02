import { describe, expect, it } from 'vitest';
import { launchFrom, seenBy, sharedCard, sharedPreview } from './launch';

// How the app was opened from a phone (job android-share): a shortcut on the app's icon (?open=…), or
// something shared to it from another app (?share-title=…&share-text=…&share-url=…).

describe('launchFrom', () => {
  it('reads each icon shortcut, and nothing else', () => {
    expect(launchFrom('?open=brain-dump')).toEqual({ open: 'brain-dump' });
    expect(launchFrom('?open=checklist')).toEqual({ open: 'checklist' });
    expect(launchFrom('?open=journal')).toEqual({ open: 'journal' });
    for (const none of ['', '?', '?open=', '?open=constructor', '?open=Journal', '?join=a.b', '?copy=abc']) expect(launchFrom(none), none).toBeNull();
  });

  it('reads what another app shared, with the parts it left empty', () => {
    expect(launchFrom('?share-title=&share-text=Buy+milk%0Aand+eggs&share-url=')).toEqual({ share: { title: '', text: 'Buy milk\nand eggs', url: '' } });
    expect(launchFrom('?share-text=100%25')).toEqual({ share: { title: '', text: '100%', url: '' } });
    expect(launchFrom('?share-title=&share-text=%20%0A&share-url=')).toBeNull();
  });
});

describe('sharedCard', () => {
  const card = (title: string, text: string, url = '') => sharedCard({ title, text, url });

  it('a web address becomes a link card, named by the page’s title', () => {
    // Chrome on Android puts the address in the text, and leaves the address part empty.
    expect(card('Ant facts', 'https://example.com/ants')).toEqual({ url: 'https://example.com/ants', title: 'Ant facts' });
    expect(card('', 'https://example.com/ants\n')).toEqual({ url: 'https://example.com/ants', title: '' });
    expect(card('Ant facts', '', 'https://example.com/ants')).toEqual({ url: 'https://example.com/ants', title: 'Ant facts' });
    expect(card('https://example.com/ants', 'https://example.com/ants')).toEqual({ url: 'https://example.com/ants', title: '' });
    // A title that is also a word of the address is still the title.
    expect(card('ants', 'https://example.com/ants')).toEqual({ url: 'https://example.com/ants', title: 'ants' });
    expect(card('Ant\n facts', 'https://example.com/ants')).toEqual({ url: 'https://example.com/ants', title: 'Ant facts' });
  });

  it('anything else becomes one note, saying nothing twice', () => {
    expect(card('', 'Buy milk\r\nand eggs')).toEqual({ text: 'Buy milk\nand eggs' });
    expect(card('Shopping', 'Buy milk')).toEqual({ text: 'Shopping\nBuy milk' });
    expect(card('Ant facts', 'Ant facts https://example.com/ants')).toEqual({ text: 'Ant facts https://example.com/ants' });
    expect(card('', 'Look at this', 'https://example.com/ants')).toEqual({ text: 'Look at this\nhttps://example.com/ants' });
    expect(card('Just a title', '')).toEqual({ text: 'Just a title' });
    expect(card('Ant facts', 'Look:\nAnt facts\nhttps://example.com/ants')).toEqual({ text: 'Look:\nAnt facts\nhttps://example.com/ants' });
    // A title that only begins a longer word of the text says something of its own.
    expect(card('Buy', 'Buying guide for tents')).toEqual({ text: 'Buy\nBuying guide for tents' });
    expect(card('', 'Look https://example.com/ants', 'https://example.com/ants')).toEqual({ text: 'Look https://example.com/ants' });
    expect(card('same', 'same', 'same')).toEqual({ text: 'same' });
    // An address that only begins a longer one of the text is another page, so it is kept.
    expect(card('', 'Compare https://example.com/ants/2', 'https://example.com/ants')).toEqual({ text: 'Compare https://example.com/ants/2\nhttps://example.com/ants' });
    for (const text of ['Look (https://example.com/ants).', 'Link:https://example.com/ants', '[Ants](https://example.com/ants) by Sam', '見てhttps://example.com/ants', 'https://example.com/ants/2 and https://example.com/ants/'])
      expect(card('', text, 'https://example.com/ants'), text).toEqual({ text });
  });

  it('only http(s) addresses make a link card', () => {
    expect(card('x', 'javascript:alert(1)')).toEqual({ text: 'x\njavascript:alert(1)' });
    expect(card('', '', 'file:///etc/passwd')).toEqual({ text: 'file:///etc/passwd' });
  });
});

describe('sharedPreview', () => {
  it('shows what will be added on one line, cut when it is long', () => {
    expect(sharedPreview({ url: 'https://example.com/', title: 'Ant facts' })).toBe('Ant facts https://example.com/');
    expect(sharedPreview({ text: 'Buy milk\n\nand eggs' })).toBe('Buy milk and eggs');
    const long = sharedPreview({ text: '🐜'.repeat(500) });
    expect(Array.from(long)).toHaveLength(200);
    expect(long.endsWith('🐜…')).toBe(true);
  });
});

describe('seenBy', () => {
  const shares = [{ boards: ['trip', 'packing'] }];
  it('says who else will see a card on a shared or published board, and nothing for a private one', () => {
    expect(seenBy('home', shares, { trip: 'pid' })).toBe('');
    expect(seenBy('packing', shares, {})).toContain('shared with');
    expect(seenBy('trip', [], { trip: 'pid' })).toContain('public page');
    expect(seenBy('trip', shares, { trip: 'pid' })).toContain('public page');
    expect(seenBy('constructor', [], {})).toBe('');
  });
});
