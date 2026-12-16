// Install packages in a fresh checkout or worktree: `node scripts/deps.mjs` (in place of `npm ci`).
// Worktrees Claude Code makes get node_modules as a link to the main folder's
// (.claude/settings.json worktree.symlinkDirectories), which saves a full install per worker.
// A link is kept only while this checkout's packages match it; otherwise the link (never the
// folder it points at) is removed and this checkout gets its own `npm ci`, so one worker's
// install never rewrites the packages every other session is using.
import { execSync } from 'node:child_process';
import { lstatSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function isLink(path) {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}

function dropLink(path) {
  try {
    unlinkSync(path);
  } catch {
    rmdirSync(path); // a Windows junction; removes the link, not what it points at
  }
}

/** 'shared' when a matching linked node_modules is kept, 'installed' after its own install. */
export function ensureDeps({ dir, packagesMatch, install }) {
  const nm = join(dir, 'node_modules');
  if (isLink(nm)) {
    if (packagesMatch()) return 'shared';
    dropLink(nm);
  }
  install();
  return 'installed';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.cwd();
  const result = ensureDeps({
    dir,
    // npm ls fails when a package.json dependency is missing or out of range.
    packagesMatch: () => {
      try {
        execSync('npm ls --depth=0', { cwd: dir, stdio: 'ignore' });
        return true;
      } catch {
        return false;
      }
    },
    install: () => execSync('npm ci', { cwd: dir, stdio: 'inherit' }),
  });
  console.log(result === 'shared' ? 'node_modules: using the main folder\'s packages (linked)' : 'node_modules: installed');
}
