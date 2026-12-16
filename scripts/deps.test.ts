import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureDeps, locksMatch, checkoutRoot } from './deps.mjs';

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

describe('locksMatch: the shared packages are the versions this checkout locks', () => {
  const lock = { packages: { '': { name: 'note-board' }, 'node_modules/vite': { version: '8.3.1' }, 'node_modules/@esbuild/win32-x64': { version: '0.25.0', optional: true } } };
  it('same versions match; a platform-only optional package may be missing', () => {
    expect(locksMatch(lock, { packages: { 'node_modules/vite': { version: '8.3.1' } } })).toBe(true);
  });
  it('a version bumped only in the lockfile does not match', () => {
    expect(locksMatch(lock, { packages: { 'node_modules/vite': { version: '8.3.4' } } })).toBe(false);
  });
  it('a missing package, an installed optional one at another version, or no lock at all does not match', () => {
    expect(locksMatch(lock, { packages: {} })).toBe(false);
    expect(locksMatch(lock, { packages: { 'node_modules/vite': { version: '8.3.1' }, 'node_modules/@esbuild/win32-x64': { version: '0.24.0' } } })).toBe(false);
    expect(locksMatch(lock, undefined)).toBe(false);
    expect(locksMatch(undefined, { packages: {} })).toBe(false);
  });
});

describe('checkoutRoot', () => {
  it('is the folder above scripts/, wherever the script is started from', () => {
    expect(checkoutRoot()).toBe(join(import.meta.dirname, '..'));
  });
});
