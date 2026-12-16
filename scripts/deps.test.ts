import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureDeps } from './deps.mjs';

// Worktrees Claude Code makes get node_modules as a link to the main folder's
// (.claude/settings.json worktree.symlinkDirectories). Installing through that link would
// rewrite the main folder's packages under every other session, so a worktree whose packages
// differ drops the link (never the folder it points at) and installs its own.

const dirs: string[] = [];
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'deps-'));
  dirs.push(root);
  const main = join(root, 'main-node_modules');
  mkdirSync(main);
  writeFileSync(join(main, 'keep.txt'), 'shared');
  const worktree = join(root, 'worktree');
  mkdirSync(worktree);
  return { main, worktree, nm: join(worktree, 'node_modules') };
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('ensureDeps', () => {
  it('keeps a linked node_modules whose packages match, and installs nothing', () => {
    const { main, worktree, nm } = setup();
    symlinkSync(main, nm, 'junction');
    const install = vi.fn();
    expect(ensureDeps({ dir: worktree, packagesMatch: () => true, install })).toBe('shared');
    expect(install).not.toHaveBeenCalled();
    expect(lstatSync(nm).isSymbolicLink()).toBe(true);
  });

  it('a linked node_modules whose packages differ: removes only the link, then installs', () => {
    const { main, worktree, nm } = setup();
    symlinkSync(main, nm, 'junction');
    const install = vi.fn(() => {
      // The install must not run through the link.
      expect(existsSync(nm)).toBe(false);
    });
    expect(ensureDeps({ dir: worktree, packagesMatch: () => false, install })).toBe('installed');
    expect(install).toHaveBeenCalledTimes(1);
    expect(existsSync(join(main, 'keep.txt'))).toBe(true);
  });

  it('a real node_modules folder or none at all: installs as usual', () => {
    const { worktree, nm } = setup();
    const install = vi.fn();
    expect(ensureDeps({ dir: worktree, packagesMatch: () => true, install })).toBe('installed');
    mkdirSync(nm);
    expect(ensureDeps({ dir: worktree, packagesMatch: () => true, install })).toBe('installed');
    expect(install).toHaveBeenCalledTimes(2);
  });
});
