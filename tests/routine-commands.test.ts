// Routine shell commands at the Autonomous level (shared/roster/routine-commands.ts): the allow rules, toolkit
// pins in both Git Bash spellings, the agents' brief only at level 4, and the Claude adapter starting a level-4
// project's agents with the settings that allow them (never the queue agent), the office's hooks the same in both.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROUTINE_COMMANDS, bashPaths, routineAllowRules, routineAllowed, routineBrief } from '../src/shared/roster/routine-commands.js';
import { autonomyBrief } from '../src/shared/roster/autonomy.js';
import { claude } from '../src/server/providers/claude.js';

test('the rules allow everyday commands and never ones that leave the machine or throw work away', () => {
  const rules = routineAllowRules();
  for (const r of ['Bash(py:*)', 'Bash(sed:*)', 'Bash(git commit:*)', 'Bash(office-workers:*)']) assert.ok(rules.includes(r), r);
  for (const c of ['rm', 'git push', 'git reset', 'git clean', 'gh', 'curl', 'powershell', 'taskkill', 'git']) assert.ok(!ROUTINE_COMMANDS.includes(c), c);
  assert.ok(rules.every((r) => /^Bash\([^()]+:\*\)$/.test(r)));
});

test('toolkit pins are allowed as Git Bash and Windows paths', () => {
  assert.deepEqual(bashPaths('C:\\Users\\dev\\mendix-toolkit-pins\\'), ['/c/Users/dev/mendix-toolkit-pins', 'C:/Users/dev/mendix-toolkit-pins']);
  assert.deepEqual(bashPaths('/home/dev/toolkit-pins'), ['/home/dev/toolkit-pins']);
  const rules = routineAllowRules('C:\\Users\\dev\\mendix-toolkit-pins');
  assert.ok(rules.includes('Bash(/c/Users/dev/mendix-toolkit-pins/*/bin/*.sh:*)'));
  assert.ok(rules.includes('Bash(bash C:/Users/dev/mendix-toolkit-pins/*/bin/*.sh:*)'));
});

test('only the Autonomous level runs them without asking, and its Playbook says how to write commands that match', () => {
  assert.deepEqual([1, 2, 3, 4].map((l) => routineAllowed(l as 1)), [false, false, false, true]);
  assert.equal(routineAllowed(undefined), false);
  assert.equal(routineBrief(3), undefined);
  assert.doesNotMatch(autonomyBrief(3), /permission prompt/);
  assert.match(autonomyBrief(4), /never through a variable/);
  assert.match(autonomyBrief(4), /git push, rm -rf, git reset --hard\) still asks/);
});

test('the Claude adapter starts a level-4 project’s agents with the routine settings, never its queue agent', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'routine-'));
  try {
    const setup = claude.prepare!({ dir, dataDir: dir, dshProfile: '' });
    const base = JSON.parse(readFileSync(setup.settings, 'utf8'));
    const routine = JSON.parse(readFileSync(setup.routineSettings, 'utf8'));
    assert.deepEqual(routine.hooks, base.hooks, 'the same office hooks');
    assert.ok(base.permissions.allow.every((r: string) => routine.permissions.allow.includes(r)), 'the MCP tools stay allowed');
    assert.ok(!base.permissions.allow.includes('Bash(py:*)'));
    assert.ok(routine.permissions.allow.includes('Bash(py:*)'));
    const settingsOf = (autonomy?: 1 | 2 | 3 | 4, station?: string) => {
      const args = claude.launch({ h: { info: { id: 'w1', kind: 'agent' } } as never, args: [], autonomy, station, cwd: dir, setup } as never).args;
      return args[args.indexOf('--settings') + 1];
    };
    assert.equal(settingsOf(4), setup.routineSettings);
    assert.equal(settingsOf(3), setup.settings);
    assert.equal(settingsOf(undefined), setup.settings);
    assert.equal(settingsOf(4, 'queue'), setup.settings);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
