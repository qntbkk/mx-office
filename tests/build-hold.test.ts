// The Build hold (server/build-hold/, shared/build-hold.ts, bin/build-guard.js): Build waits until the architecture
// (Stage 3) and the build plan (Stage 4) are clear, the Project Manager's rule. In a real build a Lead got past the
// toolkit's plan rule with an adoption and Build ran for hours on an unsigned Stage 3. Now, while either stage isn't
// clear, the floor's marker is in place and every worker's guard holds model writes and Build dispatches (never
// architecture or build plan work); the first held call raises one card, the Project Manager can allow Build for N hours
// (audited, lapsing by itself), and the agents held are told once Build may go. Also: a stage the office can't tell for
// twenty minutes is one card pointing at the machine check, and spend booked to no stage reads "Setup / stage unknown".
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ALLOW_OPTIONS, allowHours, buildMissing, clearText, DEFAULT_ALLOW_HOURS, holdCard, holdNow, holdReason, KEEP_OPTION, LATER_OPTION, MAX_ALLOW_HOURS, missingText, RECHECK_OPTION, STAGE_UNKNOWN_MS, stageUnknown, unknownCard, type HoldView } from '../src/shared/build-hold.js';
import { holdWaivers } from '../src/shared/gate-play.js';
import { heldCall, LATER_MS, lookHold, type BuildHoldDeps, type HoldFloor } from '../src/server/build-hold/index.js';
import { holdMarkerPath } from '../src/server/build-hold/marker.js';
import { clearHoldRecords, holdRecordOf } from '../src/server/build-hold/store.js';
import { buildGuardHook } from '../src/server/build-hold/hook.js';
import { officeBuildHold } from '../src/server/build-hold/guard.js';
import { Readable } from 'node:stream';
import { buildHoldLines, BUILD_HOLD_HEADING } from '../src/server/build-hold/playbook.js';
import type { CardAnswer } from '../src/server/stage-gate/reconcile.js';
import type { EscalationAsk } from '../src/shared/roster/escalation.js';
import { AuditLog, useAudit } from '../src/server/audit/index.js';
import type { AuditEvent } from '../src/shared/audit.js';
import { NO_STAGE_LABEL, STAGE_TITLE } from '../src/shared/budget/types.js';
import { varianceOf } from '../src/shared/budget/forecast.js';
import type { BudgetPlan } from '../src/shared/budget/types.js';
// @ts-expect-error plain JS, no types
import { buildDispatch, decide } from '../bin/build-guard.js';

const v = (id: string, status: string, detail?: string) => ({ id, title: { '3': 'Architecture & Design', '4': 'Build Plan' }[id] ?? `Stage ${id}`, status, ...(detail ? { detail } : {}) });
const toolkit = (verdicts: HoldView['verdicts'], more: Partial<HoldView> = {}): HoldView => ({ toolkit: true, entry: 'migration', verdicts, decisions: [], stage: { check: { source: 'office', sha: 'abc', at: 1 } }, ...more });
const PLANNING = [v('P', 'PASS'), v('0', 'PASS'), v('1', 'PASS'), v('2', 'PASS'), v('3', 'PENDING'), v('4', 'FAIL', 'build-plan.md missing'), v('5', 'MANUAL')];
const CLEAR = [v('P', 'PASS'), v('0', 'PASS'), v('1', 'PASS'), v('2', 'PASS'), v('3', 'PASS'), v('4', 'PASS'), v('5', 'MANUAL')];

test('Build waits for Stages 3 and 4: passed, waived, signed off or a mode that skips them is clear; an unapproved agent waiver and no verdicts are not', () => {
  assert.equal(buildMissing({ toolkit: false, verdicts: PLANNING }), undefined, 'not a toolkit project: nothing held');
  assert.equal(buildMissing(toolkit(PLANNING, { entry: 'assurance' })), undefined, 'an assurance review has no pipeline');
  assert.deepEqual(buildMissing(toolkit(PLANNING))!.map((m) => [m.id, m.status, m.detail]), [['3', 'PENDING', undefined], ['4', 'FAIL', 'build-plan.md missing']]);
  assert.deepEqual(buildMissing(toolkit(CLEAR)), []);
  assert.deepEqual(buildMissing(toolkit([v('P', 'PASS'), v('3', 'WAIVED', 'not owed (mode: greenfield)'), v('4', 'WAIVED', 'not owed (mode: greenfield)')])), [], 'the entry mode waives them');
  assert.deepEqual(buildMissing(toolkit([v('P', 'PASS'), v('0', 'PASS'), v('5', 'MANUAL')])), [], 'a mode whose dashboard has no Stage 3 or 4');
  // An agent's adoption the Project Manager hasn't approved: the stage gate turns it back (gate-play.ts holdWaivers), and Build stays held.
  const adopted = [v('P', 'PASS'), ...['0', '1', '2', '3', '4'].map((id) => v(id, 'WAIVED', 'this project joined the toolkit at stage 5: building on assumed gates · underlying check: FAIL')), v('5', 'MANUAL')];
  assert.deepEqual(buildMissing(toolkit(adopted)), [], 'approved (or the stage gate not holding it): clear');
  assert.deepEqual(buildMissing(toolkit(holdWaivers(adopted, ['0', '1', '2', '3', '4'])))!.map((m) => `${m.id}:${m.status}`), ['3:FAIL', '4:FAIL']);
  // Signed off: the register's sign-off row, or the Project Manager's sign-off in the office not yet recorded.
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'MANUAL'), v('4', 'PASS')], { decisions: [{ stage: '3', decision: 'Stage 3 (Architecture & Design) signed off by the Project Manager', status: 'CONFIRMED 2026-12-19' }] })), []);
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'MANUAL'), v('4', 'PASS')], { signoffs: [{ stage: '3', by: 'Pat', at: 1 }] })), []);
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PENDING'), v('4', 'PASS')], { decisions: [{ stage: '3', decision: 'Take Stage 3 as ASSUMED', status: 'ASSUMED 2026-12-18' }] }))!.map((m) => m.id), ['3'], 'an ASSUMED row is not a sign-off');
  // A FAIL is something gate-check examined and found wrong: an agent's sign-off row in the register doesn't clear it.
  const signedRow = { stage: '4', decision: 'Signed off: Stage 4 build plan', status: 'CONFIRMED' };
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS'), v('4', 'FAIL', 'stage4_closing_rows: 3 open gaps')], { decisions: [signedRow] }))!.map((m) => `${m.id}:${m.status}`), ['4:FAIL']);
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS'), v('4', 'PENDING')], { decisions: [signedRow] })), [], 'signed in the register before gate-check ran again: clear');
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS'), v('4', 'FAIL')], { signoffs: [{ stage: '4', by: 'Pat', at: 1 }] })), [], 'the Project Manager’s own sign-off in the office');
  // A PASS on an auto-mode ASSUMED row (Interview mode: auto; --adopt writes one) isn't clear unless the Project Manager approved the waiver that wrote it.
  const assumed4 = v('4', 'PASS', 'build-plan.md present, 12 rows closed, and a Stage-4 decision is ASSUMED by auto-mode in PROJECT.md (Interview mode: auto) — a human confirms it before release');
  const auto = buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS'), assumed4]))!;
  assert.deepEqual(auto.map((m) => `${m.id}:${m.status}`), ['4:ASSUMED']);
  assert.equal(missingText(auto), 'Stage 4 (Build Plan) is only ASSUMED by auto-mode, not confirmed by a person');
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS'), assumed4], { approved: ['0', '1', '2', '3', '4'] })), [], 'the adoption that wrote it approved');
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS'), assumed4], { signoffs: [{ stage: '4', by: 'Pat', at: 1 }] })), []);
  // The dashboard clips long notes: the register's ASSUMED row with no CONFIRMED one says it too.
  const assumedRow = { stage: '3', decision: 'Stage 3 design taken as assumed · consentBy: auto-mode · consentAt: 2026-12-18', status: 'ASSUMED' };
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS', 'fit-gap, blueprint render, design system, wireframes present and …'), v('4', 'PASS')], { decisions: [assumedRow] }))!.map((m) => `${m.id}:${m.status}`), ['3:ASSUMED']);
  assert.deepEqual(buildMissing(toolkit([...PLANNING.slice(0, 4), v('3', 'PASS'), v('4', 'PASS')], { decisions: [assumedRow, { stage: '3', decision: 'Stage 3 signed off by Pat', status: 'CONFIRMED 2026-12-19' }] })), [], 'a person confirmed it');
  // No verdicts at all: held, as unknown.
  const unknown = buildMissing(toolkit([v('P', 'PASS')], { stage: { check: { source: 'committed', error: 'gate-check took longer than 300 s' } } }))!;
  assert.deepEqual(unknown.map((m) => `${m.id}:${m.status}`), ['3:UNKNOWN', '4:UNKNOWN']);
  assert.match(missingText(unknown), /can't see Stage 3 \(Architecture & Design\) and Stage 4 \(Build Plan\): gate-check has no stage verdicts/);

  const missing = buildMissing(toolkit(PLANNING))!;
  assert.equal(missingText(missing), 'Stage 3 (Architecture & Design) is PENDING and Stage 4 (Build Plan) is FAIL');
  assert.equal(missingText([{ id: '3', title: 'Architecture & Design', status: 'MANUAL' }]), 'Stage 3 (Architecture & Design) is not signed off');
  assert.equal(holdNow(missing, undefined, 10), true);
  assert.equal(holdNow(missing, { hours: 4, until: 20, by: 'Pat', at: 0 }, 10), false, 'allowed for a while');
  assert.equal(holdNow(missing, { hours: 4, until: 20, by: 'Pat', at: 0 }, 20), true, 'the allowance lapsed');
  assert.equal(holdNow([], undefined, 10), false);
  assert.equal(holdNow(undefined, undefined, 10), false);
  const why = holdReason(missing);
  assert.match(why, /^Build is held: Stage 3 \(Architecture & Design\) is PENDING and Stage 4 \(Build Plan\) is FAIL\./);
  assert.match(why, /architecture\/ files, build-plan\.md, module briefs, mxcli check and every read still work/);
  assert.match(why, /Don’t adopt or waive the stages/);
});

test('the card says what is missing and who was held; the answer allows Build for N hours or keeps it held', () => {
  const card = holdCard(buildMissing(toolkit(PLANNING))!, 'Ava', 'the toolkit’s exec.sh');
  assert.equal(card.title, 'Build held: Stage 3 and Stage 4 not clear yet');
  assert.match(card.details, /^Ava tried the toolkit’s exec\.sh, and the office held it: Stage 3/);
  assert.match(card.details, /Stage 4 \(Build Plan\): build-plan\.md missing/);
  assert.deepEqual(card.options, [...ALLOW_OPTIONS, KEEP_OPTION]);
  assert.equal(card.recommendation, KEEP_OPTION);

  assert.equal(allowHours('reply', `Go with: ${ALLOW_OPTIONS[0]}`), 4);
  assert.equal(allowHours('reply', `Go with: ${ALLOW_OPTIONS[1]}`), 24);
  assert.equal(allowHours('reply', 'Allow Build for 8 hours, then we review'), 8);
  assert.equal(allowHours('reply', 'allow it for 1.5h'), 1.5);
  assert.equal(allowHours('reply', 'Allow 2 days'), 48);
  assert.equal(allowHours('reply', 'allow build for 500 hours'), MAX_ALLOW_HOURS);
  assert.equal(allowHours('reply', 'yes, go ahead'), DEFAULT_ALLOW_HOURS);
  assert.equal(allowHours('approve', ''), DEFAULT_ALLOW_HOURS);
  assert.equal(allowHours('reply', `Go with: ${KEEP_OPTION}`), undefined);
  // ⭐ Keep holding picked, then ✅ Approve (approving the recommendation): the words win, Build stays held.
  assert.equal(allowHours('approve', `Go with: ${KEEP_OPTION}`), undefined);
  assert.equal(allowHours('approve', 'No, finish the plan first'), undefined);
  assert.equal(allowHours('approve', `Go with: ${ALLOW_OPTIONS[1]}`), 24);
  assert.equal(allowHours('reply', 'No, finish the plan first'), undefined);
  assert.equal(allowHours('reply', 'Fine for now I guess'), undefined, 'other words keep it held');
  assert.equal(allowHours('reject', 'Allow Build for 4 hours'), undefined);
  assert.equal(allowHours('dismiss', ''), undefined);

  assert.match(clearText('clear'), /^Build is no longer held: Stage 3 \(Architecture & Design\) and Stage 4 \(Build Plan\) are clear/);
  assert.match(clearText('allowed', { hours: 4, until: Date.UTC(2026, 11, 19, 12, 0), by: 'Pat', at: 0 }), /^The Project Manager \(Pat\) allowed Build for 4 hours, until 2026-12-19 12:00 UTC/);
});

test('the guard holds model writes and Build dispatches, never reads, mxcli check or architecture and build plan work', () => {
  const marker = { floor: 'shop', since: 1, missing: [], reason: 'Build is held: Stage 3 is PENDING.' };
  const bash = (command: string) => ({ tool_name: 'Bash', tool_input: { command } });
  const agentCall = (subagent_type: string, prompt: string, tool = 'Agent') => ({ tool_name: tool, tool_input: { subagent_type, description: prompt.slice(0, 40), prompt } });
  assert.equal(decide(bash('mxcli exec 01-domain.mdl -p App.mpr'), undefined), undefined, 'no marker: Build isn’t held');

  const held = decide(bash('cd mdl && bash ../bin/exec.sh 01-domain.mdl'), marker);
  assert.deepEqual([held.why, held.reason], ["the toolkit's exec.sh", "Build is held: Stage 3 is PENDING. (Held: the toolkit's exec.sh.)"]);
  assert.equal(decide(bash('mxcli exec 01-domain.mdl -p App.mpr'), marker).why, 'mxcli exec');
  for (const ok of ['mxcli check 01-domain.mdl -p App.mpr', 'mxcli show entities -p App.mpr', 'git add architecture/blueprint.md && git commit -m plan', 'cat build-plan.md', 'bash bin/gate-check.sh'])
    assert.equal(decide(bash(ok), marker), undefined, ok);
  assert.equal(decide({ tool_name: 'Edit', tool_input: { file_path: 'build-plan.md' } }, marker), undefined);
  // The same model write through Claude Code's PowerShell tool (Windows workers have it) is held just the same.
  const ps = (command: string) => ({ tool_name: 'PowerShell', tool_input: { command } });
  assert.equal(decide(ps('mxcli exec build.mdl -p app.mpr'), marker).why, 'mxcli exec');
  assert.equal(decide(ps('& "C:\\tools\\mxcli.exe" exec build.mdl -p app.mpr'), marker).why, 'mxcli exec');
  assert.ok(decide(ps('bash project-bin/exec.sh build.mdl'), marker));
  assert.equal(decide(ps('mxcli check build.mdl -p app.mpr'), marker), undefined);

  // The toolkit's MDL agent is Build; the developer subagent only when sent to build, not to draft the architecture or the plan.
  assert.equal(decide(agentCall('mdl-agent', 'Write the MDL for the Orders module'), marker).why, 'a Build dispatch to mdl-agent');
  assert.equal(decide(agentCall('developer', 'Implement the Order approval microflows from build-plan.md row 7'), marker).why, 'a Build dispatch to developer');
  assert.ok(decide(agentCall('developer', 'Create the microflows listed in build-plan.md and draft their MDL scripts', 'Task'), marker), 'Task is the same tool');
  assert.equal(decide(agentCall('developer', 'Draft architecture/blueprint.md and the build plan for the migration'), marker), undefined);
  assert.equal(decide(agentCall('developer', 'Update the build-plan with the module briefs, then implement nothing yet: write the module briefs'), marker), undefined);
  assert.equal(decide(agentCall('developer', 'Review the domain model and list open questions'), marker), undefined, 'no Build words');
  assert.equal(decide(agentCall('developer', 'Create the module briefs for Orders and Billing'), marker), undefined, 'module briefs are build plan work');
  assert.equal(decide(agentCall('tester', 'Implement Playwright tests for the order pages'), marker), undefined, 'only the developer subagents');
  assert.equal(decide(agentCall('ui-ux-designer', 'Build the page wireframes'), marker), undefined);
  assert.equal(buildDispatch({ subagent_type: 'developer', prompt: 'Build the Orders page and its microflows' }), 'a Build dispatch to developer');
  assert.equal(decide(bash('mxcli exec x.mdl'), { floor: 'shop' }).reason.startsWith('Build is held: the project’s architecture (Stage 3)'), true, 'a marker without a reason still says why');
});

test('the hook only starts Node while the marker is there, and denies through Claude Code’s hook output', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'build-guard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = path.join(import.meta.dirname, '..', 'bin', 'build-guard.js');
  const hook = buildGuardHook(dir, script, '/usr/bin/node')!;
  assert.equal(hook.matcher, 'Bash|PowerShell|Agent|Task', 'PowerShell too: Claude Code’s shell tool on Windows');
  const fwd = (p: string) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);
  assert.equal(hook.hooks[0].command, `if [ -f '${fwd(path.join(dir, 'build-hold.json'))}' ]; then '/usr/bin/node' '${fwd(script)}' '${fwd(path.join(dir, 'build-hold.json'))}'; fi`);
  assert.equal(buildGuardHook(dir, ''), undefined, 'no guard script, no hook');

  const marker = path.join(dir, 'build-hold.json');
  writeFileSync(marker, JSON.stringify({ floor: 'shop', since: 1, missing: [], reason: 'Build is held: Stage 4 (Build Plan) is FAIL.' }));
  const run = (payload: object) => spawnSync(process.execPath, [script, marker], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, AGENT_OFFICE_HOOK_URL: '' } });
  const denied = run({ tool_name: 'Bash', tool_input: { command: 'mxcli exec x.mdl' } });
  assert.equal(denied.status, 0);
  const out = JSON.parse(denied.stdout);
  assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^Build is held: Stage 4 \(Build Plan\) is FAIL\. \(Held: mxcli exec\.\)$/);
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'mxcli check x.mdl' } }).stdout, '');
  assert.equal(run({ tool_name: 'Agent', tool_input: { subagent_type: 'architect-agent', prompt: 'Draft the architecture' } }).stdout, '');
  rmSync(marker);
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'mxcli exec x.mdl' } }).stdout, '', 'the marker gone: nothing held');
});

interface Raised {
  ask: EscalationAsk;
  who?: { workerId: string; by: string; role?: string };
}

function fakeDeps(dataDir: string, view: { current: HoldView | undefined }, budget: { current?: string } = {}) {
  let now = Date.UTC(2026, 11, 19, 1, 0);
  const cards = new Map<string, Raised & { state: CardAnswer }>();
  const told: { role?: string; text: string }[] = [];
  const settled: { id: string; why: string }[] = [];
  const rechecks: string[] = [];
  let n = 0;
  const deps: BuildHoldDeps = {
    dataDir,
    now: () => now,
    view: async () => view.current,
    budgetStage: () => budget.current,
    raise(_f, ask, who) {
      const id = `e${++n}`;
      cards.set(id, { ask, ...(who ? { who } : {}), state: { status: 'open' } });
      return { id, ...(who?.role ? { role: who.role } : { role: who ? undefined : 'pm' }) };
    },
    card: (_f, id) => cards.get(id)?.state,
    settle(_f, id, why) {
      settled.push({ id, why });
      const c = cards.get(id);
      if (c) c.state = { status: 'resolved', resolution: { verdict: 'dismiss', text: why, by: 'The office', at: now } };
    },
    async tell(_f, role, text) {
      told.push({ role, text });
      return undefined;
    },
    recheck: (f) => void rechecks.push(f.id),
    changed: () => undefined,
  };
  const answer = (id: string, verdict: string, text: string, by = 'Pat') => {
    cards.get(id)!.state = { status: 'resolved', resolution: { verdict, text, by, at: now } };
  };
  return { deps, cards, told, settled, rechecks, answer, tick: (ms: number) => (now += ms), at: () => now };
}

function withAudit(t: { after(fn: () => void): void }, dir: string): AuditEvent[] {
  const seen: AuditEvent[] = [];
  useAudit(new AuditLog(path.join(dir, 'audit')), (e) => seen.push(e));
  t.after(() => useAudit(undefined));
  return seen;
}

test('end to end: held while the stages aren’t clear, one card on the first held call, Allow for N hours lets Build through and lapses, Keep holding stays quiet, clear stages close it', async (t) => {
  const floorDir = mkdtempSync(path.join(tmpdir(), 'build-hold-floor-'));
  const data = mkdtempSync(path.join(tmpdir(), 'build-hold-data-'));
  t.after(() => {
    clearHoldRecords();
    rmSync(floorDir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  });
  const audit = withAudit(t, data);
  const f: HoldFloor = { id: 'shop', dir: floorDir };
  const view = { current: toolkit(PLANNING) as HoldView | undefined };
  const { deps, cards, told, settled, answer, tick, at } = fakeDeps(data, view);
  const marker = holdMarkerPath(floorDir);
  const ava = { workerId: 'w-ava', by: 'Ava', role: 'lead-developer' };

  // Planning: the marker says why; no card until someone tries to build.
  let rec = await lookHold(deps, f);
  assert.ok(existsSync(marker));
  const m = JSON.parse(readFileSync(marker, 'utf8'));
  assert.deepEqual([m.floor, m.missing.map((x: { id: string }) => x.id)], ['shop', ['3', '4']]);
  assert.match(m.reason, /^Build is held: Stage 3 \(Architecture & Design\) is PENDING and Stage 4 \(Build Plan\) is FAIL/);
  assert.equal(cards.size, 0);
  assert.ok(audit.some((e) => e.action === 'build-hold.on'));

  // Ava's exec.sh is held: one card for her, however many calls follow.
  heldCall(deps, f, ava, "the toolkit's exec.sh", 'bash bin/exec.sh 01.mdl');
  heldCall(deps, f, { workerId: 'w-ava', by: 'Ava', role: 'lead-developer' }, 'a Build dispatch to developer', 'Implement the microflows');
  assert.equal(cards.size, 1);
  const card = cards.get('e1')!;
  assert.deepEqual([card.ask.title, card.ask.urgency, card.ask.trigger, card.who?.role], ['Build held: Stage 3 and Stage 4 not clear yet', 'important', 'plan', 'lead-developer']);
  assert.equal(audit.filter((e) => e.action === 'build-hold.denied').length, 2);
  assert.equal(audit.find((e) => e.action === 'build-hold.denied')?.actor.name, 'Ava');

  // The Project Manager allows Build for 4 hours: audited, the marker goes, the card's answer reaches Ava (nobody else to tell).
  answer('e1', 'reply', `Go with: ${ALLOW_OPTIONS[0]}`);
  rec = await lookHold(deps, f);
  assert.equal(existsSync(marker), false);
  assert.deepEqual([rec?.allow?.hours, rec?.allow?.by, rec?.allow?.until], [4, 'Pat', at() + 4 * 3_600_000]);
  const allowed = audit.find((e) => e.action === 'build-hold.allowed')!;
  assert.deepEqual([allowed.actor.name, allowed.severity, (allowed.details as { hours: number }).hours], ['Pat', 'notice', 4]);
  assert.equal(told.length, 0, 'Ava has the answer on her card');
  // Kept on disk: a restart keeps the allowance.
  clearHoldRecords();
  assert.equal(holdRecordOf(data, 'shop').allow?.hours, 4);

  // The allowance lapses with the stages still not clear: held again, a new card on the next held call.
  tick(4 * 3_600_000 + 1);
  rec = await lookHold(deps, f);
  assert.ok(existsSync(marker));
  assert.equal(rec?.allow, undefined);
  assert.ok(audit.some((e) => e.action === 'build-hold.allow-ended'));
  heldCall(deps, f, { workerId: 'w-dev', by: 'Dan', role: 'lead-tester' }, 'mxcli exec', 'mxcli exec x.mdl');
  assert.equal(cards.size, 2);

  // Keep holding: no new card for a while, whoever is held.
  answer('e2', 'reply', `Go with: ${KEEP_OPTION}`);
  rec = await lookHold(deps, f);
  assert.ok(audit.some((e) => e.action === 'build-hold.kept'));
  assert.equal(rec?.quietUntil, at() + LATER_MS);
  heldCall(deps, f, ava, 'mxcli exec', 'mxcli exec y.mdl');
  assert.equal(cards.size, 2);
  assert.ok(existsSync(marker));

  // A third card later, never answered; then the architecture and the build plan pass: the marker goes, the card closes, both held roles are told.
  tick(LATER_MS + 1);
  heldCall(deps, f, ava, 'mxcli exec', 'mxcli exec z.mdl');
  assert.equal(cards.size, 3);
  view.current = toolkit(CLEAR);
  rec = await lookHold(deps, f);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(settled.map((s) => s.id), ['e3']);
  assert.match(settled[0].why, /Stages 3 and 4 are clear/);
  assert.deepEqual(told.map((x) => x.role).sort(), ['lead-developer', 'lead-tester']);
  assert.match(told[0].text, /^Build is no longer held/);
  assert.deepEqual([rec?.since, rec?.card, rec?.heldRoles], [undefined, undefined, undefined]);
  assert.ok(audit.some((e) => e.action === 'build-hold.off'));

  // A call held by a marker the office has since taken away raises nothing.
  heldCall(deps, f, ava, 'mxcli exec', 'mxcli exec late.mdl');
  assert.equal(cards.size, 3);
});

test('end to end: a project that isn’t a toolkit pipeline is never held', async (t) => {
  const floorDir = mkdtempSync(path.join(tmpdir(), 'build-hold-floor-'));
  const data = mkdtempSync(path.join(tmpdir(), 'build-hold-data-'));
  t.after(() => {
    clearHoldRecords();
    rmSync(floorDir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  });
  withAudit(t, data);
  const view = { current: { toolkit: false, verdicts: [] } as HoldView | undefined };
  const { deps, cards } = fakeDeps(data, view);
  await lookHold(deps, { id: 'plain', dir: floorDir });
  assert.equal(existsSync(holdMarkerPath(floorDir)), false);
  assert.equal(cards.size, 0);
  view.current = undefined;
  assert.equal(await lookHold(deps, { id: 'plain', dir: floorDir }), undefined, 'the project is gone');
});

test('the stage the office can’t tell: gate-check failing or never giving verdicts, or the budget finding no stage', () => {
  const failing = toolkit(PLANNING, { stage: { check: { source: 'office', sha: 'old', stale: true, error: 'bash: gate-check.sh: No such file or directory\nexit 127', errorAt: 5 } } });
  assert.deepEqual(stageUnknown(failing), { why: 'bash: gate-check.sh: No such file or directory', gate: true });
  assert.equal(stageUnknown(toolkit(PLANNING, { stage: { check: { source: 'office', sha: 'old', stale: true } } })), undefined, 'an older commit’s verdicts while the next run comes');
  assert.equal(stageUnknown(toolkit(PLANNING)), undefined);
  assert.deepEqual(stageUnknown(toolkit([v('P', 'PASS')], { stage: { check: { source: 'committed' } } })), { why: 'it has given no stage verdicts yet', gate: true });
  assert.deepEqual(stageUnknown(toolkit(PLANNING, { stage: { check: { source: 'committed', error: 'gate-check took longer than 300 s' } } })), { why: 'gate-check took longer than 300 s', gate: true }, 'only the committed dashboard, and gate-check failing');
  assert.deepEqual(stageUnknown(toolkit(PLANNING), '—'), { why: 'the budget still finds no stage for the project', gate: false });
  assert.equal(stageUnknown(toolkit(PLANNING), '3'), undefined);
  assert.equal(stageUnknown({ toolkit: false }, '—'), undefined, 'spend outside a pipeline is not unknown');
  assert.equal(stageUnknown(toolkit([], { entry: 'assurance', stage: undefined }), '—'), undefined);

  const card = unknownCard({ why: 'bash: gate-check.sh: No such file or directory', gate: true }, Date.UTC(2026, 11, 18, 21, 51), { held: true, verdicts: false, budgetUnknown: true });
  assert.equal(card.title, "Stage unknown: gate-check can't run (bash: gate-check.sh: No such file or directory)");
  assert.match(card.details, /^Since 2026-12-18 21:51 UTC the office can't tell which stage/);
  assert.match(card.details, /Meanwhile the stage strip shows no stage\. The budget books spend to “Setup \/ stage unknown”\. Build is held/);
  assert.match(card.details, /machine check on the project’s board \(🧰 Project setup › 🩺 Machine check/);
  assert.deepEqual(card.options, [RECHECK_OPTION, LATER_OPTION]);
  assert.equal(unknownCard({ why: 'x', gate: false }, 0, { held: false, verdicts: true, budgetUnknown: true }).title, 'Stage unknown: spend is booked to Setup / stage unknown');
  // Only what is so: older verdicts that pass Stages 3 and 4 keep Build going and a stage on the strip.
  const stale = unknownCard({ why: 'x', gate: true }, 0, { held: false, verdicts: true, budgetUnknown: false });
  assert.match(stale.details, /Meanwhile the stage strip shows the stage from the last verdicts gate-check gave, which may be out of date\. Build is not held: the last verdicts the office has say the architecture and the build plan are clear/);
  assert.doesNotMatch(stale.details, /Build is held|Setup \/ stage unknown|shows no stage/);
});

test('end to end: after twenty minutes unknown one card for whoever covers Management; Re-check runs gate-check, Leave it waits four hours, a known stage closes it', async (t) => {
  const floorDir = mkdtempSync(path.join(tmpdir(), 'build-hold-floor-'));
  const data = mkdtempSync(path.join(tmpdir(), 'build-hold-data-'));
  t.after(() => {
    clearHoldRecords();
    rmSync(floorDir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  });
  const audit = withAudit(t, data);
  const f: HoldFloor = { id: 'shop', dir: floorDir };
  const failing = toolkit([v('P', 'PASS')], { stage: { check: { source: 'committed', error: 'gate-check took longer than 300 s' } } });
  const view = { current: failing as HoldView | undefined };
  const { deps, cards, settled, rechecks, answer, tick } = fakeDeps(data, view);

  await lookHold(deps, f);
  assert.ok(existsSync(holdMarkerPath(floorDir)), 'no verdicts: Build is held too');
  tick(STAGE_UNKNOWN_MS - 60_000);
  await lookHold(deps, f);
  assert.equal(cards.size, 0, 'not yet');
  tick(60_000);
  let rec = await lookHold(deps, f);
  assert.equal(cards.size, 1);
  const card = cards.get('e1')!;
  assert.equal(card.ask.title, "Stage unknown: gate-check can't run (gate-check took longer than 300 s)");
  assert.equal(card.who, undefined, 'for whoever covers Management');
  assert.equal(rec?.unknown?.card, 'e1');
  assert.ok(audit.some((e) => e.action === 'stage-unknown.raised' && e.severity === 'warning'));
  await lookHold(deps, f);
  assert.equal(cards.size, 1, 'one card');

  // Checked the machine: gate-check runs again, and the clock starts over.
  answer('e1', 'reply', `Go with: ${RECHECK_OPTION}`);
  rec = await lookHold(deps, f);
  assert.deepEqual(rechecks, ['shop']);
  assert.equal(rec?.unknown?.card, undefined);
  tick(STAGE_UNKNOWN_MS);
  await lookHold(deps, f);
  assert.equal(cards.size, 2, 'still unknown twenty minutes on: asked again');

  // Leave it for now: not again for four hours.
  answer('e2', 'reply', `Go with: ${LATER_OPTION}`);
  await lookHold(deps, f);
  tick(STAGE_UNKNOWN_MS);
  await lookHold(deps, f);
  assert.equal(cards.size, 2);
  tick(LATER_MS);
  await lookHold(deps, f);
  assert.equal(cards.size, 3);

  // gate-check gives verdicts again: the card closes.
  view.current = toolkit(PLANNING);
  rec = await lookHold(deps, f);
  assert.equal(rec?.unknown, undefined);
  assert.deepEqual(settled.map((s) => s.id), ['e3']);
  assert.ok(audit.some((e) => e.action === 'stage-unknown.cleared'));
});

test('spend booked to no stage reads “Setup / stage unknown” in the budget', () => {
  assert.equal(NO_STAGE_LABEL, 'Setup / stage unknown');
  assert.equal(STAGE_TITLE['—'], 'Setup / stage unknown');
  const rows = varianceOf({ lines: [{ stage: '—', usd: 10 }] } as unknown as BudgetPlan, { '—': 118.36 }, '5');
  assert.equal(rows.find((r) => r.stage === '—')?.label, 'Setup / stage unknown');
});

test('the Playbook tells the Lead Developer what is held and whoever covers Management that the card is the only override', () => {
  const dev = buildHoldLines('lead-developer');
  assert.equal(dev[0], BUILD_HOLD_HEADING);
  assert.ok(dev.some((l) => /holds every model write \(`mxcli exec`, `bin\/exec\.sh`\)/.test(l)));
  assert.ok(dev.some((l) => /Architecture and build plan work is never held/.test(l)));
  assert.ok(!dev.some((l) => /You cover Management/.test(l)));
  assert.deepEqual(buildHoldLines('lead-tester'), []);
  assert.ok(buildHoldLines('lead-tester', [], true).some((l) => /You cover Management/.test(l)));
  assert.ok(buildHoldLines('pm').some((l) => /never tell anyone to adopt or waive/.test(l)));
  assert.ok(buildHoldLines('chief-analyst', ['lead-developer']).some((l) => /holds every model write/.test(l)), 'a role that also covers development');
});

test("POST /office/build-hold: the worker's own token, a build-hold.denied event under its name, and the card for it while Build is held", async (t) => {
  const floorDir = mkdtempSync(path.join(tmpdir(), 'build-hold-floor-'));
  const data = mkdtempSync(path.join(tmpdir(), 'build-hold-data-'));
  t.after(() => {
    clearHoldRecords();
    rmSync(floorDir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  });
  const audit = withAudit(t, data);
  const { deps, cards } = fakeDeps(data, { current: toolkit(PLANNING) });
  await lookHold(deps, { id: 'shop', dir: floorDir });
  const floor = { id: 'shop', dir: floorDir, def: { name: 'Shop' }, workers: { authenticate: (id: string, token: string) => (id === 'w1' && token === 'tok' ? { id: 'w1', name: 'Ada' } : undefined) } };
  const ctx = { workerFloor: (id: string) => (id === 'w1' ? floor : undefined) };
  const call = async (token: string, body: unknown) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', headers: { authorization: `Bearer ${token}` } });
    let status = 0;
    const res = { writeHead: (s: number) => ((status = s), res), end: () => undefined, headersSent: false };
    await (officeBuildHold as (...a: unknown[]) => Promise<void>)(ctx, req, res, new URL('http://127.0.0.1/office/build-hold?worker=w1'), deps, () => 'lead-developer');
    return status;
  };
  assert.equal(await call('wrong', {}), 401);
  assert.equal(audit.filter((e) => e.action === 'build-hold.denied').length, 0);
  assert.equal(await call('tok', { why: 'mxcli exec', command: 'mxcli exec x.mdl' }), 200);
  const denied = audit.find((e) => e.action === 'build-hold.denied')!;
  assert.deepEqual([denied.actor, denied.floor, denied.details], [{ kind: 'agent', name: 'Ada', id: 'w1' }, 'shop', { why: 'mxcli exec', command: 'mxcli exec x.mdl' }]);
  assert.equal(cards.size, 1);
  assert.deepEqual(cards.get('e1')!.who, { workerId: 'w1', by: 'Ada', role: 'lead-developer' });
});
