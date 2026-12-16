import { describe, expect, it } from 'vitest';
import config from '../vite.config.ts';

// Linked worktrees share node_modules (scripts/deps.mjs), so Vite's cache, which defaults to
// node_modules/.vite, would be shared by every session's dev server and test run at once.
describe('vite cache', () => {
  it('lives in each checkout, not in node_modules', () => {
    const resolved = typeof config === 'function' ? config({ command: 'serve', mode: 'development', isPreview: false }) : config;
    expect(resolved.cacheDir).toBe('.vite');
  });
});
