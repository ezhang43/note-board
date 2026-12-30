import { describe, expect, it } from 'vitest';
import { focusCard } from './focusCard';

describe('focusCard store', () => {
  it('opens, switches, and closes a focused card id and notifies subscribers', () => {
    focusCard.close();
    const seen: (string | null)[] = [];
    const stop = focusCard.subscribe(() => seen.push(focusCard.get()));

    expect(focusCard.get()).toBeNull();
    focusCard.open('k1');
    expect(focusCard.get()).toBe('k1');
    focusCard.open('k1'); // idempotent: no duplicate notification
    focusCard.open('k2');
    expect(focusCard.get()).toBe('k2');
    focusCard.close();
    expect(focusCard.get()).toBeNull();
    focusCard.close(); // idempotent

    stop();
    expect(seen).toEqual(['k1', 'k2', null]);
  });
});
