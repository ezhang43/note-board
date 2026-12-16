// Install packages in a fresh checkout or worktree: `node scripts/deps.mjs` (in place of `npm ci`).
// Worktrees Claude Code makes get node_modules as a link to the main folder's
// (.claude/settings.json worktree.symlinkDirectories), which saves a full install per worker.
// A link is kept only while this checkout's packages match it; otherwise the link (never the
// folder it points at) is removed and this checkout gets its own `npm ci`, so one worker's
// install never rewrites the packages every other session is using.
import { execSync } from 'node:child_process';
import { lstatSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

/** The checkout this script belongs to, wherever it is started from (npm ci walks up to it too). */
export function checkoutRoot() {
  return join(dirname(fileURLToPath(import.meta.url)), '..');
}

/**
 * True when the installed packages (npm's own record of them, node_modules/.package-lock.json)
 * are exactly the versions this checkout's package-lock.json asks for. Optional packages for
 * other platforms are listed in the lock but never installed, so they may be missing.
 */
export function locksMatch(lock, installed) {
  const want = lock?.packages;
  const have = installed?.packages;
  if (!want || !have) return false;
  return Object.entries(want).every(([path, pkg]) => {
    if (!path.startsWith('node_modules/')) return true;
    const got = have[path];
    if (!got) return pkg.optional === true;
    return got.version === pkg.version;
  });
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
  const dir = checkoutRoot();
  const readJson = (file) => {
    try {
      return JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch {
      return undefined;
    }
  };
  const result = ensureDeps({
    dir,
    // npm ls fails when a package.json dependency is missing or out of range; locksMatch catches
    // a version changed only in package-lock.json.
    packagesMatch: () => {
      try {
        execSync('npm ls --depth=0', { cwd: dir, stdio: 'ignore' });
      } catch {
        return false;
      }
      return locksMatch(readJson('package-lock.json'), readJson('node_modules/.package-lock.json'));
    },
    install: () => execSync('npm ci', { cwd: dir, stdio: 'inherit' }),
  });
  console.log(result === 'shared' ? "node_modules: using the main folder's packages (linked)" : 'node_modules: installed');
}
