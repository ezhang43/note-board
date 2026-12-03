// @ts-check
// Second-opinion code review by Google Gemini through the Antigravity CLI (owner request,
// 2026-12-03; CLAUDE.md rule 10).
//   node scripts/gemini-review.mjs <medium|high> [base]
// Reviews everything this branch changes since it left <base> (default origin/build/v1),
// committed or not, read-only. Prints Gemini's findings; Claude checks each one before acting.
// Gemini can't run git in headless mode, so the diff goes to a temp file it is allowed to read.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The Gemini model for a review level, or null when that level gets no Gemini review.
 * @param {string | undefined} level
 */
export function modelFor(level) {
  if (level === 'medium') return 'gemini-4-neon-medium';
  if (level === 'high') return 'gemini-4-neon-high';
  return null;
}

/**
 * @param {string} diffPath
 * @param {string[]} newFiles untracked files, which a git diff leaves out
 */
export function reviewPrompt(diffPath, newFiles) {
  const lines = [
    'You are a second reviewer on a change written by another AI model (Claude).',
    `The change is the git diff in ${diffPath}; read it first.`,
    'The project rules are in CLAUDE.md and SPEC.md; read any repo file you need for context.',
    'Do not edit any files and do not run commands.',
    '',
    'Report only real problems, most serious first. For each: file:line, what is wrong, a concrete',
    'input or scenario that breaks it, and a suggested fix. Cover correctness bugs, missed edge',
    'cases, inefficiency, needless complexity, and missing tests. Skip style nits.',
    'If nothing is worth fixing, say "No findings". Under 500 words.',
  ];
  if (newFiles.length > 0) {
    lines.push('', 'New files in this change (not in the diff; read them too):', ...newFiles.map((f) => `- ${f}`));
  }
  return lines.join('\n');
}

/**
 * Why a command failed, in a few words. `||`, not `??`: an empty stderr says nothing.
 * @param {{ status: number | null, stderr?: string | null, signal?: string | null, error?: Error }} r
 */
export function failureReason(r) {
  return r.error?.message || r.stderr?.trim() || (r.signal ? `signal ${r.signal}` : `exit ${r.status}`);
}

/**
 * @param {string[]} args
 * @param {string} [cwd]
 */
function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${failureReason(r)}`);
  return r.stdout;
}

function main() {
  const [level, base = 'origin/build/v1'] = process.argv.slice(2);
  const model = modelFor(level);
  if (!model) {
    console.log(`Gemini review: none at level "${level ?? ''}" (only medium and high get one).`);
    return;
  }
  if (spawnSync('agy', ['--version'], { encoding: 'utf8' }).status !== 0) {
    console.log('Gemini review: not available here (the agy CLI is only on the owner\'s Windows computer).');
    return;
  }
  // Work from the repo root, so new-file paths match the diff's and CLAUDE.md is where the prompt says.
  const root = git(['rev-parse', '--show-toplevel']).trim();
  const from = git(['merge-base', base, 'HEAD'], root).trim();
  const diff = git(['diff', from], root);
  // -z: plain paths, not quoted or escaped ones for names with accents.
  const newFiles = git(['ls-files', '--others', '--exclude-standard', '-z'], root).split('\0').filter(Boolean);
  if (diff.trim() === '' && newFiles.length === 0) {
    console.log('Gemini review: nothing changed.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'gemini-review-'));
  try {
    const diffPath = join(dir, 'change.diff').replace(/\\/g, '/');
    writeFileSync(diffPath, diff);
    const r = spawnSync(
      'agy',
      ['-p', reviewPrompt(diffPath, newFiles), '--model', model, '--mode', 'plan', '--add-dir', dir, '--print-timeout', '300s'],
      { cwd: root, encoding: 'utf8', timeout: 330_000, maxBuffer: 16 * 1024 * 1024 },
    );
    process.stdout.write(r.stdout ?? '');
    if (r.status !== 0) {
      console.log(`Gemini review: failed (${failureReason(r)}).`);
      process.exitCode = 1;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
