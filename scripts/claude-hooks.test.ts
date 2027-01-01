import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bashGuardHook, editRoot, riskyChanges, riskyEditHook, typecheckHook, worktreePaths } from './claude-hooks.mjs';

// Claude Code hooks (.claude/settings.json): a warning before Claude edits a file where a bug can
// lose the owner's data, and a type check after it edits a TypeScript file.

const project = 'C:\\Users\\ezhan\\Projects\\note-board';
const edit = (file_path: string) => ({ tool_name: 'Edit', tool_input: { file_path } });

describe('risky-edit hook', () => {
  it('warns before editing a saving, sync, undo or deleting file', () => {
    const out = riskyEditHook(edit(`${project}\\src\\sync\\firebase.ts`), project);
    expect(out?.hookSpecificOutput.hookEventName).toBe('PreToolUse');
    expect(out?.hookSpecificOutput.additionalContext).toContain('src/sync/firebase.ts');
    expect(out?.hookSpecificOutput.additionalContext).toContain('high-risk');
  });

  it('says who merges it: the crew coordinator after /check-pr, not the owner (owner, 2026-11-23)', () => {
    const text = riskyEditHook(edit('src/sync/firebase.ts'), project)?.hookSpecificOutput.additionalContext;
    expect(text).toContain('/check-pr');
    expect(text).not.toContain('waits for the owner');
  });

  it('works with forward slashes, a different drive-letter case and relative paths', () => {
    expect(riskyEditHook(edit('c:/Users/ezhan/Projects/note-board/src/store/core.ts'), project)).not.toBeNull();
    expect(riskyEditHook(edit('src/model/persist.ts'), project)).not.toBeNull();
    expect(riskyEditHook(edit('/home/me/note-board/firestore.rules'), '/home/me/note-board')).not.toBeNull();
  });

  it('stays quiet for ordinary files, test files and files outside the project', () => {
    expect(riskyEditHook(edit(`${project}\\src\\components\\Card.tsx`), project)).toBeNull();
    expect(riskyEditHook(edit(`${project}\\src\\store\\sync.test.ts`), project)).toBeNull();
    expect(riskyEditHook(edit('C:\\elsewhere\\src\\sync\\firebase.ts'), project)).toBeNull();
    expect(riskyEditHook(edit(`${project}-copy\\src\\sync\\firebase.ts`), project)).toBeNull();
    expect(riskyEditHook({ tool_name: 'Edit', tool_input: {} }, project)).toBeNull();
  });
});

describe('risky changes (for picking the review level)', () => {
  it('lists the risky files among the changed ones, once each and ignoring blank lines', () => {
    const changed = 'src/App.tsx\nsrc/store/core.ts\r\n\nsrc/store/core.ts\nsrc/store/core.test.ts\nfirestore.rules\n';
    expect(riskyChanges(changed)).toEqual(['src/store/core.ts', 'firestore.rules']);
  });

  it('is empty when nothing risky changed', () => {
    expect(riskyChanges('src/components/Card.tsx\nCHANGELOG.md\n')).toEqual([]);
    expect(riskyChanges('')).toEqual([]);
  });
});

describe('typecheck hook', () => {
  const passes = () => ({ ok: true, output: '' });
  const fails = () => ({ ok: false, output: Array.from({ length: 100 }, (_, i) => `error ${i}`).join('\n') });

  it('type-checks after a TypeScript file in the project changes', () => {
    let ran = 0;
    const run = () => (ran++, passes());
    expect(typecheckHook(edit(`${project}\\src\\App.tsx`), project, run)).toEqual({ code: 0, message: '' });
    expect(typecheckHook(edit(`${project}\\src\\model\\types.ts`), project, run).code).toBe(0);
    expect(ran).toBe(2);
  });

  it('reports errors back to Claude (exit code 2), cut to a readable length', () => {
    const res = typecheckHook(edit(`${project}\\src\\App.tsx`), project, fails);
    expect(res.code).toBe(2);
    expect(res.message).toContain('npm run typecheck');
    expect(res.message).toContain('error 0');
    expect(res.message).not.toContain('error 99');
  });

  it('says the packages are missing instead of reporting type errors', () => {
    const res = typecheckHook(edit(`${project}\\src\\App.tsx`), project, () => null);
    expect(res.code).toBe(2);
    expect(res.message).toContain(`node scripts/deps.mjs in ${project}`);
  });

  it('skips other files, node_modules and files outside the project', () => {
    const run = () => {
      throw new Error('should not run');
    };
    for (const f of [
      `${project}\\SPEC.md`,
      `${project}\\src\\styles.css`,
      `${project}\\scripts\\publish-rules.mjs`,
      `${project}\\node_modules\\x\\index.d.ts`,
      'C:\\Temp\\scratch.ts',
    ]) {
      expect(typecheckHook(edit(f), project, run)).toEqual({ code: 0, message: '' });
    }
  });
});

// Worktrees (Q19, owner "yes" 2027-01-01): a job's own copy of the project, often inside the main folder.
describe('which copy of the project an edit belongs to', () => {
  const inside = `${project}/.claude/worktrees/my-job`;
  const beside = 'C:/Users/ezhan/Projects/wt-other-job';
  const roots = [project, project.replace(/\\/g, '/'), inside, beside];

  it('picks the worktree, also one that sits inside the main folder', () => {
    expect(editRoot(`${project}\\.claude\\worktrees\\my-job\\src\\sync\\firebase.ts`, roots)).toBe(inside);
    expect(editRoot('c:/Users/ezhan/Projects/wt-other-job/src/App.tsx', roots)).toBe(beside);
  });

  it('stays on the main folder for its own files, relative paths and anything outside', () => {
    for (const f of [`${project}\\src\\App.tsx`, 'src/App.tsx', 'C:\\elsewhere\\src\\App.tsx', `${inside}-2/src/App.tsx`, undefined]) {
      expect(editRoot(f, roots)).toBe(project);
    }
  });

  it('reads the worktrees from `git worktree list --porcelain`, and none from nothing', () => {
    const listed = `worktree C:/a b/note-board\r\nHEAD 123\r\nbranch refs/heads/main\r\n\r\nworktree ${beside}\r\nHEAD 456\r\ndetached\r\n`;
    expect(worktreePaths(listed)).toEqual(['C:/a b/note-board', beside]);
    expect(worktreePaths('')).toEqual([]);
  });
});

describe('hooks run on a real worktree (Q19)', () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'claude-hooks.mjs');
  let dir = '';
  let main = '';
  let inside = '';
  let beside = '';
  const run = (mode: string, file: string) =>
    spawnSync(process.execPath, [script, mode], {
      input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: file }, cwd: dirname(file) }),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: main },
    });

  const install = (root: string) => {
    mkdirSync(join(root, 'node_modules', 'typescript'), { recursive: true });
    writeFileSync(join(root, 'node_modules', 'typescript', 'package.json'), '{}');
  };

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hooks-')));
    main = join(dir, 'main');
    inside = join(main, '.claude', 'worktrees', 'job');
    beside = join(dir, 'beside');
    mkdirSync(main);
    const git = (...args: string[]) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: main, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr);
    };
    writeFileSync(join(main, 'package.json'), JSON.stringify({ scripts: { typecheck: 'node where.cjs' } }));
    writeFileSync(join(main, 'where.cjs'), 'console.log("checked " + process.cwd()); process.exit(1);');
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    git('worktree', 'add', '-q', '-b', 'job', inside);
    git('worktree', 'add', '-q', '-b', 'beside', beside);
    install(main); // `inside` finds these packages too, as Node and npm look in the folders above
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('reminds about a risky file in a worktree, naming it from that worktree', () => {
    for (const root of [main, inside, beside]) {
      expect(run('risky', join(root, 'src', 'model', 'history.ts')).stdout, root).toContain('"src/model/history.ts is a high-risk file');
    }
    expect(run('risky', join(dir, 'elsewhere', 'src', 'model', 'history.ts')).stdout).toBe('');
  });

  it('says how to install the packages where there are none, instead of reporting type errors', () => {
    const res = run('typecheck', join(beside, 'src', 'App.tsx'));
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('node scripts/deps.mjs');
    expect(res.stderr).not.toContain('typecheck failed');
    expect(res.stderr).not.toContain('checked ');
  });

  it('type-checks the copy that was edited, and nothing for a file outside the project', () => {
    install(beside);
    for (const root of [main, inside, beside]) {
      const res = run('typecheck', join(root, 'src', 'App.tsx'));
      expect(res.status, root).toBe(2);
      expect(res.stderr.split(/\r?\n/), root).toContain(`checked ${root}`);
    }
    expect(run('typecheck', join(dir, 'elsewhere', 'App.tsx')).status).toBe(0);
  });
});

// Bash guard (owner "go" 2026-10-21, job #153): refuses the commands that hurt other crew sessions.
describe('bash guard hook', () => {
  const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });
  const worker = {};
  const coordinator = { CREW_COORDINATOR: '1' };
  const refused = (command: string, env: Record<string, string | undefined> = worker) => {
    const res = bashGuardHook(bash(command), env);
    expect(res.code, command).toBe(2);
    expect(res.message, command).not.toBe('');
    return res.message;
  };
  const allowed = (command: string, env: Record<string, string | undefined> = worker) =>
    expect(bashGuardHook(bash(command), env), command).toEqual({ code: 0, message: '' });

  it('refuses broad pkill and killall, however they are reached', () => {
    expect(refused('pkill -f playwright')).toContain('kill <pid>');
    refused('killall node');
    refused('pkill vite');
    refused('npm test; pkill -f chromium');
    refused('cd x && killall -9 node');
    refused('sudo pkill node');
    refused('npm run dev & sleep 1 && pkill -f vite', coordinator); // the coordinator is no exception
  });

  it('allows killing one process by the PID this session started', () => {
    allowed('kill 1234');
    allowed('kill $DEV_PID');
    allowed('echo pkill is not allowed');
    allowed('git commit -m "ban pkill"');
  });

  it('refuses a force push to build/v1 or main, for everyone', () => {
    refused('git push --force origin build/v1');
    refused('git push -f origin main');
    refused('git push origin main --force-with-lease');
    refused('git push --force-with-lease=main origin build/v1', coordinator);
    refused('git push -fu origin build/v1');
    refused('git push origin +build/v1:main', coordinator);
    refused('git -C /x push origin HEAD:refs/heads/main --force', coordinator);
  });

  it('refuses pushing onto main or build/v1 unless this is the crew coordinator', () => {
    for (const cmd of [
      'git push origin build/v1:main',
      'git push origin HEAD:main',
      'git push origin 1949b37abc:main',
      'git push origin :main',
      'git push origin HEAD:refs/heads/main',
      'git push origin main',
      'git push origin build/v1',
      'git push origin HEAD:build/v1',
      'npm test && git push origin build/v1:main',
    ]) {
      expect(refused(cmd)).toContain('crew coordinator');
      allowed(cmd, coordinator);
    }
  });

  it('allows an ordinary push of a work branch, for workers and the coordinator', () => {
    for (const cmd of [
      'git push -u origin crew-guard-rails',
      'git push origin HEAD',
      'git push origin crew-guard-rails:crew-guard-rails',
      'git push',
      'git push --force-with-lease origin crew-guard-rails',
      'git push origin main-menu',
      'git fetch origin main',
      'git merge origin/build/v1',
    ]) {
      allowed(cmd);
      allowed(cmd, coordinator);
    }
  });

  it('guards PowerShell commands the same way (Windows)', () => {
    const ps = (command: string) => ({ tool_name: 'PowerShell', tool_input: { command } });
    expect(bashGuardHook(ps('git push origin build/v1'), worker).code).toBe(2);
    expect(bashGuardHook(ps('git push --force origin main'), coordinator).code).toBe(2);
    expect(bashGuardHook(ps('cd C:\\x; git.exe push origin HEAD:build/v1'), worker).code).toBe(2);
    expect(bashGuardHook(ps('git push -u origin my-job'), worker)).toEqual({ code: 0, message: '' });
  });

  it('ignores other tools and calls with no command', () => {
    expect(bashGuardHook({ tool_name: 'Edit', tool_input: { file_path: 'pkill' } }, worker)).toEqual({ code: 0, message: '' });
    expect(bashGuardHook({ tool_name: 'Bash', tool_input: {} }, worker)).toEqual({ code: 0, message: '' });
  });
});

describe('.claude/settings.json exec-form hooks (Q15)', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  type HookEntry = { type: string; command: string; args?: string[]; timeout?: number };
  type Group = { matcher: string; hooks: HookEntry[] };
  const settings = () => JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')) as { hooks: Record<string, Group[]> };

  it('configures all three hooks in exec form with ${CLAUDE_PROJECT_DIR} in args', () => {
    const { hooks } = settings();
    const all = [...hooks.PreToolUse, ...hooks.PostToolUse].flatMap((g) => g.hooks);
    expect(all).toHaveLength(3);
    expect(all.map((h) => ({ command: h.command, args: h.args }))).toEqual([
      { command: 'node', args: ['${CLAUDE_PROJECT_DIR}/scripts/claude-hooks.mjs', 'bash'] },
      { command: 'node', args: ['${CLAUDE_PROJECT_DIR}/scripts/claude-hooks.mjs', 'risky'] },
      { command: 'node', args: ['${CLAUDE_PROJECT_DIR}/scripts/claude-hooks.mjs', 'typecheck'] },
    ]);
  });

  it('executes the bash guard hook directly from its exec-form command and args', () => {
    const guard = settings().hooks.PreToolUse.find((g) => g.matcher === 'Bash|PowerShell')!.hooks[0];
    expect(guard.args).toBeDefined();
    const args = guard.args!.map((a) => a.replaceAll('${CLAUDE_PROJECT_DIR}', root));
    const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
    delete env.CREW_COORDINATOR;

    const refused = spawnSync(process.execPath, args, {
      input: JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git push origin main' } }),
      encoding: 'utf8',
      env,
    });
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('crew coordinator');

    const allowed = spawnSync(process.execPath, args, {
      input: JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git push -u origin my-branch' } }),
      encoding: 'utf8',
      env,
    });
    expect(allowed.status).toBe(0);
  });

  it('sets worktree.baseRef to "head" (Q17) and enables typescript-lsp (Q18)', () => {
    const raw = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')) as {
      worktree?: { baseRef?: string; symlinkDirectories?: string[] };
      enabledPlugins?: Record<string, boolean>;
    };
    expect(raw.worktree?.baseRef).toBe('head');
    expect(raw.enabledPlugins?.['typescript-lsp@claude-plugins-official']).toBe(true);
  });
});
