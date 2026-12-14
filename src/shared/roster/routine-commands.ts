// Routine shell commands at the Autonomous level: a project at level 4 lets its Claude agents run the everyday
// commands of analysis and build work (reading and editing files, Python and Node scripts, the pinned toolkit's
// scripts, git add and commit) without stopping for a permission prompt. The autonomy level decides which
// decisions go to the Project Manager (autonomy.ts); Claude Code's permission rules decide which commands an
// agent may run, so at level 4 the office adds these allow rules to the settings its agents start with
// (server/providers/claude.ts). Claude Code checks deny and ask rules before allow rules, so commands the
// project or the machine's user settings deny or always ask about (git push, rm -rf…) still do.
//
// A rule only matches a command that starts with it, and each part of a chained command is checked on its
// own: `$T/bin/x.sh` (a script through a variable) never matches, so agents get the brief below. Pure: the
// browser imports it too.

import type { AutonomyLevel } from './autonomy.js';

/** The level from which routine commands run without asking. */
export const ROUTINE_LEVEL: AutonomyLevel = 4;
export const routineAllowed = (level: AutonomyLevel | undefined): boolean => level !== undefined && level >= ROUTINE_LEVEL;

/** The commands, each allowed with whatever follows it. */
export const ROUTINE_COMMANDS: readonly string[] = [
  // Looking around and reading
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'diff', 'sort', 'uniq', 'cut', 'tr', 'awk', 'jq', 'echo', 'printf', 'pwd', 'cd', 'export', 'test', 'true', 'basename', 'dirname', 'realpath', 'file', 'stat', 'date',
  // Changing files
  'sed', 'mkdir', 'touch', 'cp', 'mv', 'tee',
  // Scripts
  'py', 'python', 'python3', 'node', 'npx tsx',
  // The office's own commands
  'office-workers', 'office-queue',
  // git, short of anything that leaves the machine or throws work away
  'git status', 'git diff', 'git log', 'git show', 'git add', 'git commit', 'git mv', 'git restore --staged', 'git ls-files', 'git rev-parse', 'git branch --show-current', 'git grep', 'git blame',
];

/** A Windows path as Claude Code sees it in a Git Bash command: /c/Users/… and C:/Users/…; other paths as they are. */
export function bashPaths(p: string): string[] {
  const fwd = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const m = /^([A-Za-z]):\/(.*)$/.exec(fwd);
  return m ? [`/${m[1].toLowerCase()}/${m[2]}`, `${m[1].toUpperCase()}:/${m[2]}`] : [fwd];
}

/** Claude Code allow rules for the routine commands, and the scripts of every toolkit pin under `pinsDir`. */
export function routineAllowRules(pinsDir?: string): string[] {
  const rules = ROUTINE_COMMANDS.map((c) => `Bash(${c}:*)`);
  for (const dir of pinsDir ? bashPaths(pinsDir) : []) rules.push(`Bash(${dir}/*/bin/*.sh:*)`, `Bash(bash ${dir}/*/bin/*.sh:*)`);
  return rules;
}

/** For the agents' Playbook at a level where routine commands run without asking: write commands the rules match. */
export function routineBrief(level: AutonomyLevel): string | undefined {
  if (!routineAllowed(level)) return undefined;
  return [
    'Routine shell commands run without a permission prompt at this level (reading and editing files in your worktree, Python and Node scripts, the toolkit’s scripts, git add and commit), as long as every part of the command starts with the command itself:',
    '- call a toolkit script by its full path (`/c/…/bin/x.sh` or `bash /c/…/bin/x.sh`), never through a variable (`T=…; $T/bin/x.sh` always asks);',
    '- write or change a file with the Write and Edit tools, not `cat > file <<EOF` or an inline script;',
    '- put settings such as PYTHONUTF8 in the command itself (`PYTHONUTF8=1 py script.py`) or leave them out, rather than a separate `export …;` chain;',
    '- anything that leaves the machine or throws work away (git push, rm -rf, git reset --hard) still asks, by design.',
  ].join('\n');
}
