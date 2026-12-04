import { describe, expect, it, vi } from 'vitest';
import { buildRequest, fail, NETWORK_FAILURE, readReply, stoppedBy, TIMEOUT, type AiResult } from './ai';
import {
  BAD_TIDY_ANSWER,
  TIDY_ALREADY,
  TIDY_CHANGED,
  TIDY_EMPTY,
  TIDY_MAX_INPUT,
  TIDY_MAX_OUTPUT,
  TIDY_SCHEMA,
  TIDY_TOO_LONG,
  buildTidyRequest,
  canTidyNote,
  checkTidyInput,
  readTidiedText,
  readTidyResult,
  tidyNote,
} from './aiTidy';
import { createAiStore } from '../store/ai';
import type { BoardCard, Card, CompletedCard, LinkCard, NoteCard, TodoCard } from './types';

function note(overrides: Partial<NoteCard> = {}): NoteCard {
  return {
    id: 'n1',
    kind: 'note',
    color: 'stone',
    collapsed: false,
    x: 0,
    y: 0,
    w: null,
    h: null,
    text: 'hello wrld',
    ...overrides,
  };
}

function todo(): TodoCard {
  return { id: 't1', kind: 'todo', color: 'stone', collapsed: false, x: 0, y: 0, w: null, h: null, title: 'List', items: [], completedOpen: false };
}

function link(): LinkCard {
  return { id: 'l1', kind: 'link', color: 'stone', collapsed: false, x: 0, y: 0, w: null, h: null, title: 'Link', url: 'https://example.com' };
}

function boardCard(): BoardCard {
  return { id: 'b1', kind: 'board', color: 'stone', collapsed: false, x: 0, y: 0, w: null, h: null, boardId: 'sub' };
}

function completed(): CompletedCard {
  return { id: 'c1', kind: 'completed', color: 'stone', collapsed: false, x: 0, y: 0, w: null, h: null, groups: [] };
}

describe('canTidyNote', () => {
  const base = {
    card: note() as Card | undefined,
    boardId: 'home',
    shares: [] as { root: string; boards: string[]; owner: boolean; role?: string }[],
    sharesKnown: true,
    preview: false,
    isJournalBoard: false,
  };

  it('allows an ordinary board note on the person’s own board', () => {
    expect(canTidyNote(base)).toBe(true);
  });

  it('refuses checklists, links, board cards, completed records and missing cards', () => {
    expect(canTidyNote({ ...base, card: todo() })).toBe(false);
    expect(canTidyNote({ ...base, card: link() })).toBe(false);
    expect(canTidyNote({ ...base, card: boardCard() })).toBe(false);
    expect(canTidyNote({ ...base, card: completed() })).toBe(false);
    expect(canTidyNote({ ...base, card: undefined })).toBe(false);
  });

  it('refuses Journal notes (by board or by Journal-only card fields)', () => {
    expect(canTidyNote({ ...base, isJournalBoard: true })).toBe(false);
    expect(canTidyNote({ ...base, card: note({ rich: [{ type: 'p', runs: [{ text: 'hi' }] }] }) })).toBe(false);
    expect(canTidyNote({ ...base, card: note({ general: 0 }) })).toBe(false);
  });

  it('refuses when viewing an old version (preview)', () => {
    expect(canTidyNote({ ...base, preview: true })).toBe(false);
  });

  it('refuses on a view-only or comment-only shared board', () => {
    expect(
      canTidyNote({
        ...base,
        boardId: 'shared1',
        shares: [{ root: 'shared1', boards: ['shared1'], owner: false, role: 'view' }],
      }),
    ).toBe(false);
    expect(
      canTidyNote({
        ...base,
        boardId: 'shared1',
        shares: [{ root: 'shared1', boards: ['shared1'], owner: false, role: 'comment' }],
      }),
    ).toBe(false);
  });

  it('refuses on a board shared with this person by someone else, even as editor (root or sub-board)', () => {
    const shares = [{ root: 'shared1', boards: ['shared1', 'sub1'], owner: false, role: 'edit' }];
    expect(canTidyNote({ ...base, boardId: 'shared1', shares })).toBe(false);
    expect(canTidyNote({ ...base, boardId: 'sub1', shares })).toBe(false);
  });

  it('refuses while shares are not yet known', () => {
    expect(canTidyNote({ ...base, sharesKnown: false })).toBe(false);
  });

  it('allows a board this person shared themselves', () => {
    const shares = [{ root: 'mine1', boards: ['mine1', 'mineSub'], owner: true, role: 'edit' }];
    expect(canTidyNote({ ...base, boardId: 'mine1', shares })).toBe(true);
    expect(canTidyNote({ ...base, boardId: 'mineSub', shares })).toBe(true);
  });
});

describe('checkTidyInput', () => {
  it('refuses empty and whitespace-only notes', () => {
    expect(checkTidyInput('')).toEqual({ ok: false, reason: 'empty', message: TIDY_EMPTY });
    expect(checkTidyInput('   \n\t  ')).toEqual({ ok: false, reason: 'empty', message: TIDY_EMPTY });
  });

  it('accepts notes up to 20,000 characters and refuses notes over 20,000 characters', () => {
    expect(checkTidyInput('a'.repeat(TIDY_MAX_INPUT))).toEqual({ ok: true });
    expect(checkTidyInput('a'.repeat(TIDY_MAX_INPUT + 1))).toEqual({
      ok: false,
      reason: 'too-long',
      message: TIDY_TOO_LONG,
    });
  });
});

describe('buildTidyRequest and tidyNote', () => {
  it('sends only the note text, with structured output and data-not-instructions prompt', () => {
    const req = buildTidyRequest('buy  milk\n- eggs');
    expect(req.user).toBe('buy  milk\n- eggs');
    expect(req.system.toLowerCase()).toContain('spelling');
    expect(req.system.toLowerCase()).toContain('grammar');
    expect(req.system.toLowerCase()).toContain('data');
    expect(req.system.toLowerCase()).toContain('instructions');
    expect(req.schema).toBe(TIDY_SCHEMA);

    const apiBody = buildRequest({
      model: 'claude-haiku-5-5',
      system: req.system,
      user: req.user,
      schema: req.schema,
      maxTokens: req.maxTokens,
    });
    expect(apiBody.messages).toEqual([{ role: 'user', content: 'buy  milk\n- eggs' }]);
    expect(apiBody.output_config.format.type).toBe('json_schema');
  });

  it('counts one use through askClaude and sends only the note text', async () => {
    const mem = () => {
      const m = new Map<string, string>();
      return {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => void m.set(k, v),
        removeItem: (k: string) => void m.delete(k),
      };
    };
    const bodies: string[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(String(init?.body ?? ''));
      return new Response(
        JSON.stringify({
          type: 'message',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify({ text: 'Buy milk\n- Eggs' }) }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof globalThis.fetch;

    const aiStore = createAiStore({ session: mem(), device: mem(), now: () => new Date(2026, 11, 4), fetch: fetchMock });
    aiStore.setKey('sk-ant-api03-TESTKEY-abcd1234', { remember: false, uid: 'u1' });

    const res = await tidyNote({
      ask: (args) => aiStore.ask(args),
      uid: 'u1',
      text: 'buy  milk\n- eggs',
    });
    expect(res).toEqual({ kind: 'ready', text: 'Buy milk\n- Eggs' });
    expect(aiStore.usesThisMonth()).toBe(1);
    expect(bodies).toHaveLength(1);
    const parsed = JSON.parse(bodies[0]);
    expect(parsed.messages).toEqual([{ role: 'user', content: 'buy  milk\n- eggs' }]);
    expect(parsed.output_config.format.type).toBe('json_schema');
  });

  it('sends nothing for an empty or over-limit note', async () => {
    const ask = vi.fn(async (): Promise<AiResult> => ({ ok: true, value: { text: 'x' } }));
    expect(await tidyNote({ ask, uid: 'u1', text: '   ' })).toEqual({ kind: 'empty', message: TIDY_EMPTY });
    expect(await tidyNote({ ask, uid: 'u1', text: 'a'.repeat(TIDY_MAX_INPUT + 1) })).toEqual({
      kind: 'error',
      message: TIDY_TOO_LONG,
    });
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('readTidiedText and readTidyResult', () => {
  it('rejects missing text, non-string text, empty/whitespace text, and text over 40,000 characters', () => {
    expect(readTidiedText(null)).toBeNull();
    expect(readTidiedText('plain')).toBeNull();
    expect(readTidiedText({})).toBeNull();
    expect(readTidiedText({ text: 123 })).toBeNull();
    expect(readTidiedText({ text: null })).toBeNull();
    expect(readTidiedText({ text: '' })).toBeNull();
    expect(readTidiedText({ text: '   \n\t ' })).toBeNull();
    expect(readTidiedText({ text: 'a'.repeat(TIDY_MAX_OUTPUT + 1) })).toBeNull();
    expect(readTidiedText({ text: 'a'.repeat(TIDY_MAX_OUTPUT) })).toBe('a'.repeat(TIDY_MAX_OUTPUT));
  });

  it('does not silently truncate >40,000 chars through readReply + readTidyResult', () => {
    const huge = 'a'.repeat(TIDY_MAX_OUTPUT + 50);
    const reply = readReply(
      { type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ text: huge }) }] },
      TIDY_SCHEMA,
    );
    expect(readTidyResult(reply, 'short')).toEqual({ kind: 'error', message: BAD_TIDY_ANSWER });
  });

  it('maps bad-reply and invalid shapes to BAD_TIDY_ANSWER', () => {
    expect(readTidyResult(fail('bad-reply', 'wrong shape'), 'hello')).toEqual({ kind: 'error', message: BAD_TIDY_ANSWER });
    expect(readTidyResult({ ok: true, value: {} }, 'hello')).toEqual({ kind: 'error', message: BAD_TIDY_ANSWER });
    expect(readTidyResult({ ok: true, value: { text: '' } }, 'hello')).toEqual({ kind: 'error', message: BAD_TIDY_ANSWER });
    expect(readTidyResult({ ok: true, value: { text: 'a'.repeat(TIDY_MAX_OUTPUT + 1) } }, 'hello')).toEqual({
      kind: 'error',
      message: BAD_TIDY_ANSWER,
    });
  });

  it('returns already-tidy when tidied text equals original text', () => {
    expect(readTidyResult({ ok: true, value: { text: 'Already neat.' } }, 'Already neat.')).toEqual({
      kind: 'already-tidy',
      message: TIDY_ALREADY,
    });
  });

  it('preserves plain error messages from askClaude and handles cancellation', () => {
    expect(readTidyResult(NETWORK_FAILURE, 'hello')).toEqual({ kind: 'error', message: NETWORK_FAILURE.message });
    expect(readTidyResult(fail('cancelled', 'Stopped.'), 'hello')).toEqual({ kind: 'cancelled' });
  });

  it('exports the changed-while-tidying message', () => {
    expect(TIDY_CHANGED).toBe('The note changed while tidying. Try again.');
  });
});

describe('tidyNote time-out', () => {
  // Stands in for askClaude: waits until it is stopped, then says why from the signal's reason.
  const hangs = (args: { signal?: AbortSignal }) =>
    new Promise<AiResult>((resolve) => args.signal?.addEventListener('abort', () => resolve(stoppedBy(args.signal))));

  it('ends a request that hangs with the "took too long" message', async () => {
    const res = await tidyNote({ ask: hangs, uid: 'u1', text: 'teh note', timeoutMs: 20 });
    expect(res).toEqual({ kind: 'error', message: TIMEOUT.message });
  });

  it('a Cancel before the time-out is a cancel, not a time-out', async () => {
    const ctrl = new AbortController();
    const pending = tidyNote({ ask: hangs, uid: 'u1', text: 'teh note', signal: ctrl.signal, timeoutMs: 60_000 });
    ctrl.abort();
    expect(await pending).toEqual({ kind: 'cancelled' });
  });

  it('leaves no timer running after an answer', async () => {
    vi.useFakeTimers();
    try {
      const ask = vi.fn(async (): Promise<AiResult> => ({ ok: true, value: { text: 'Fixed.' } }));
      await tidyNote({ ask, uid: 'u1', text: 'fixd' });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
