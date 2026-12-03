import { describe, expect, it } from 'vitest';
import { failureReason, modelFor, reviewPrompt } from './gemini-review.mjs';

describe('gemini-review', () => {
  it('picks the model from the review level (owner decision, 2026-12-03)', () => {
    expect(modelFor('medium')).toBe('gemini-4-neon-medium');
    expect(modelFor('high')).toBe('gemini-4-neon-high');
  });

  it('refuses levels that get no Gemini review', () => {
    expect(modelFor('low')).toBeNull();
    expect(modelFor('none')).toBeNull();
    expect(modelFor(undefined)).toBeNull();
  });

  it('points Gemini at the diff file and lists new files', () => {
    const prompt = reviewPrompt('C:/tmp/x/change.diff', ['src/new.ts', 'e2e/new.spec.ts']);
    expect(prompt).toContain('C:/tmp/x/change.diff');
    expect(prompt).toContain('src/new.ts');
    expect(prompt).toContain('e2e/new.spec.ts');
    expect(prompt).toMatch(/do not edit/i);
    expect(prompt).toContain('No findings');
  });

  it('says there are no new files when there are none', () => {
    expect(reviewPrompt('d.diff', [])).not.toContain('New files');
  });

  it('explains a failed command even when it wrote nothing to stderr', () => {
    expect(failureReason({ status: 1, stderr: '', signal: null })).toBe('exit 1');
    expect(failureReason({ status: null, stderr: '', signal: 'SIGTERM' })).toBe('signal SIGTERM');
    expect(failureReason({ status: 2, stderr: '  boom \n', signal: null })).toBe('boom');
    expect(failureReason({ status: null, error: new Error('spawn agy ENOENT'), signal: null })).toBe('spawn agy ENOENT');
  });
});
