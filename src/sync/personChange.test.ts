import { describe, expect, it, vi } from 'vitest';
import { onPersonChange, personChanged } from './personChange';

describe('telling of a change of person (code review 2026-11-30)', () => {
  it('a listener that fails stops neither the others nor the sign-in that told them', () => {
    const later = vi.fn();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stopA = onPersonChange(() => {
      throw new Error('broken');
    });
    const stopB = onPersonChange(later);
    expect(() => personChanged()).not.toThrow();
    expect(later).toHaveBeenCalledTimes(1);
    stopA();
    stopB();
    err.mockRestore();
  });

  it('a stopped listener is told nothing more', () => {
    const l = vi.fn();
    const stop = onPersonChange(l);
    stop();
    personChanged();
    expect(l).not.toHaveBeenCalled();
  });
});
