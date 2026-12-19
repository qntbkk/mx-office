// The stage gate (server/stage-gate/, shared/stage-gate.ts, gate-play.ts holdWaivers): an agent's `gate-check --adopt`
// or `--waive` needs the Project Manager. In a real build a Lead adopted Stage 5 at night (TOOLKIT-ADOPTED-AT 5,
// human-pending), gate-check marked Stages 0–4 WAIVED, the office's derived stage jumped to Build and nothing asked the
// Project Manager. Now the register and build log lines are read (on main and the team's branches), a waiver added after
// the project began or marked human-pending is an urgent card raised for the agent, and its stages don't count as done
// (strip, setup panel, sign-off card) until it is approved; the answer is audited and told to the agent. Fixture lines
// are the toolkit's own formats with neutral reasons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { holdWaivers, manualInPlay, underlyingCheck, WAIVER_HELD_TEXT } from '../src/shared/gate-play.js';
import { deriveStage } from '../src/shared/stage-derive.js';
import { adoptedStages, answerApproves, approvedStages, APPROVE_OPTION, decisionText, entryModeToken, heldModeStages, heldStages, logFacts, logWaivers, needsApproval, registerHumanPending, registerWaivers, REJECT_OPTION, stagesText, waiverCard, waiverKey, type StageWaiver } from '../src/shared/stage-gate.js';
import { newKeys, reconcile, settle, type CardAnswer } from '../src/server/stage-gate/reconcile.js';
import type { Look } from '../src/server/stage-gate/scan.js';
import { lookFloor, settleFloor, type StageGateDeps } from '../src/server/stage-gate/index.js';
import { approvedFor, dropHeld, heldFor, heldModesFor, setHeld } from '../src/server/stage-gate/held.js';
import { clearRecords } from '../src/server/stage-gate/store.js';
import { forgetScan } from '../src/server/stage-gate/scan.js';
import { stageGateLines } from '../src/server/stage-gate/playbook.js';
import { setupViewOf } from '../src/server/wizard/setup.js';
import { dashboardOf } from '../src/server/wizard/gate-source.js';
import { runGit } from '../src/server/gitgraph/index.js';
import { playbook, type PlaybookContext } from '../src/server/roster/playbooks.js';
import { defaultCoverage, managerOf, SHAPES } from '../src/shared/roster/coverage.js';
import { ROLES, type RoleId } from '../src/shared/roster/roles.js';

const REASON = 'Build starts before the Stage 2 to 4 artifacts are complete: the PM approved building on ASSUMED gates';
/** gate-check's lines in the build log, between exec.sh's table rows (the toolkit's formats). */
const BUILD_LOG = [
  '# Build log — auto-appended by bin/exec.sh',
  '',
  '| when (ISO-8601 local) | script | gate | result | detail |',
  '|---|---|---|---|---|',
  '| 2026-12-18T23:15:18+0700 | `01-domain.mdl` | not-run | 🚫 blocked | plan rule (auto): Entry mode migration, build-ready not passed and no adoption — nothing written |',
  `2026-12-18T16:17:05Z  TOOLKIT-ADOPTED-AT 5 reason: ${REASON}`,
  '2026-12-18T16:17:06Z  TOOLKIT-ADOPTED-AT 5 human-pending (Interview mode: auto)',
  '2026-12-18T16:20:00Z  OBLIGATION-WAIVED sweep reason: QA runs in the client suite',
  '2026-12-18T16:21:00Z  STAGE-WAIVED 6 reason: the client tests it',
  '| 2026-12-18T23:18:42+0700 | `01-domain.mdl` | pass | ⚠️ applied | no new errors |',
].join('\n');

const register = (extra: string[] = [], rows: string[] = []) =>
  ['# Travel approval', '', '## Decisions', '', '| Stage | Decision | Status | Notes |', '|---|---|---|---|', '| P | Entry mode: migration | CONFIRMED 2026-12-18 | intake |', ...rows, '', ...extra, ''].join('\n');
const ADOPT_LINE = `Adopted at stage: 5 — ${REASON}`;
const PENDING_ROW = `| 4 | Adopted at stage 5 (skips design/plan): ${REASON} | ASSUMED 2026-12-18 | consentBy: auto-mode · consentAt: 2026-12-18 — ✋ human-pending: a person confirms or overturns it (their name in consentBy); Stage 6 FAILs until then |`;

const v = (id: string, status: string, detail?: string) => ({ id, title: id, status, ...(detail ? { detail } : {}) });
const ADOPTED = (s: string) => `this project joined the toolkit at stage 5: ${REASON} — the stage happened (or did not) before that, and is not required here · underlying check: ${s}`;
/** The dashboard after `--adopt 5`: P passed, 0–4 WAIVED by the adoption, Build MANUAL. */
const AFTER_ADOPT = [v('P', 'PASS'), v('0', 'WAIVED', ADOPTED('PENDING')), v('1', 'WAIVED', ADOPTED('PENDING')), v('2', 'WAIVED', ADOPTED('PENDING')), v('3', 'WAIVED', `${ADOPTED('FAIL')} — ✋ no CONFIRMED row`), v('4', 'WAIVED', ADOPTED('PENDING')), v('5', 'MANUAL', 'not file-existence-checkable'), v('6', 'PENDING'), v('7', 'PENDING')];

test("the register's waiver lines, as gate-check reads them (comments skipped, P never adopted away)", () => {
  const md = register([
    '## Toolkit position',
    '',
    ADOPT_LINE,
    'Waived stage 6: the client tests it',
    '**Waived stages:** 1, 2 — requirements came from the workshop deck',
    'Waived obligation sweep: QA runs in the client suite',
    '<!-- Adopted at stage: 7 — an example nobody meant -->',
  ]);
  const w = registerWaivers(md);
  assert.deepEqual(
    w.map((x) => [x.kind, x.target, x.stages.join(''), x.reason]),
    [
      ['adopt', '5', '01234', REASON],
      ['waive', '6', '6', 'the client tests it'],
      ['waive', '1, 2', '12', 'requirements came from the workshop deck'],
    ],
  );
  assert.equal(w[0].line, ADOPT_LINE);
  assert.deepEqual(adoptedStages('P'), []);
  assert.deepEqual(adoptedStages('3'), ['0', '1', '2']);
  assert.deepEqual(registerWaivers(register(['Adopted at stage: 9 — no such stage'])), []);
  assert.equal(stagesText(['0', '1', '2', '3', '4']), 'Stages 0–4');
  assert.equal(stagesText(['3']), 'Stage 3');
  assert.equal(stagesText(['1', '3', '4']), 'Stages 1, 3 and 4');
});

test("the build log's TOOLKIT-ADOPTED-AT and STAGE-WAIVED lines: when, the reason, human-pending (other waivers change no stage)", () => {
  const log = logWaivers(BUILD_LOG);
  assert.deepEqual(log, [
    { kind: 'adopt', target: '5', at: Date.parse('2026-12-18T16:17:05Z'), reason: REASON },
    { kind: 'adopt', target: '5', at: Date.parse('2026-12-18T16:17:06Z'), humanPending: true },
    { kind: 'waive', target: '6', at: Date.parse('2026-12-18T16:21:00Z'), reason: 'the client tests it' },
  ]);
  const adopt = registerWaivers(register([ADOPT_LINE]))[0];
  assert.deepEqual(logFacts(adopt, log), { at: Date.parse('2026-12-18T16:17:05Z'), humanPending: true });
  assert.deepEqual(logFacts(adopt, log.slice(0, 1)), { at: Date.parse('2026-12-18T16:17:05Z'), humanPending: false });
  // The register's ✋ ASSUMED row says the same.
  assert.equal(registerHumanPending(register([ADOPT_LINE], [PENDING_ROW]), '5'), true);
  assert.equal(registerHumanPending(register([ADOPT_LINE]), '5'), false);
});

test('an unapproved waiver does not settle its stages: they read as what gate-check found under it; a mode waiver stays', () => {
  assert.equal(underlyingCheck(ADOPTED('FAIL')), 'FAIL');
  assert.equal(underlyingCheck('waived'), 'PENDING');
  assert.equal(holdWaivers(AFTER_ADOPT, []), AFTER_ADOPT);
  const held = holdWaivers(AFTER_ADOPT, ['0', '1', '2', '3', '4']);
  assert.deepEqual(
    held.map((x) => x.status),
    ['PASS', 'PENDING', 'PENDING', 'PENDING', 'FAIL', 'PENDING', 'MANUAL', 'PENDING', 'PENDING'],
  );
  // The entry mode's "not owed" is the project's shape, never an agent's waiver.
  const mode = [v('7', 'WAIVED', 'not owed (mode: requirements-driven) — no legacy system')];
  assert.equal(holdWaivers(mode, ['7']), mode);
  assert.ok(held[1].detail!.startsWith(`${WAIVER_HELD_TEXT} (underlying check: PENDING) — this project joined`));
  // Before: the strip said Build and Stage 5's sign-off card was in play. Held: the real stage, and no sign-off.
  assert.equal(deriveStage(AFTER_ADOPT)?.id, '5');
  assert.equal(manualInPlay(AFTER_ADOPT, '5'), true);
  assert.equal(deriveStage(held)?.id, '0');
  assert.equal(manualInPlay(held, '5'), false);
});

test('the setup view applies the held stages of its floor: the panel stays up at the real stage', () => {
  const dir = path.join(tmpdir(), 'stage-gate-view');
  const files = { 'PROJECT.md': register([ADOPT_LINE]), 'index.html': dashboardOf(AFTER_ADOPT) };
  try {
    const before = setupViewOf(files, dir);
    assert.equal(before.show, false);
    setHeld(dir, ['0', '1', '2', '3', '4']);
    const after = setupViewOf(files, dir);
    assert.equal(after.show, true);
    assert.match(after.next ?? '', /^Stage 0 — Triage & scope: Waived by an agent, waiting for the Project Manager's approval/);
    // The dashboard reader clips a long note, so a FAIL under the waiver may read PENDING: never settled either way.
    assert.match(after.verdicts?.find((x) => x.id === '3')?.status ?? '', /^(FAIL|PENDING)$/);
    assert.equal(deriveStage(after.verdicts ?? [], after.decisions)?.id, '0');
    // Without the floor, nothing held (the branch comparisons read files only).
    assert.equal(setupViewOf(files).show, false);
  } finally {
    dropHeld(dir);
  }
});

const look = (over: Partial<Look> & { md: string; log?: string; ref?: string }): Look => {
  const seen = registerWaivers(over.md).map((reg) => ({ reg, key: waiverKey(reg), ref: over.ref ?? 'main', sha: 'abc1234', log: logWaivers(over.log), projectMd: over.md }));
  return { toolkit: true, branch: 'main', sha: 'abc1234', seen, start: new Set(), ...over };
};
const NOW = Date.parse('2026-12-19T09:00:00Z');

test('a waiver added after the project began needs a card; one there from the first PROJECT.md does not, unless human-pending', () => {
  const md = register([ADOPT_LINE]);
  const key = waiverKey(registerWaivers(md)[0]);
  const later = reconcile([], look({ md, log: BUILD_LOG }), new Map([[key, { by: 'Ava', sha: 'feed123', at: NOW - 1000 }]]), NOW);
  assert.equal(later.raise.length, 1);
  const w = later.raise[0];
  assert.deepEqual([w.by, w.stages.join(''), w.humanPending, w.atStart, w.onMain, w.at], ['Ava', '01234', true, false, true, Date.parse('2026-12-18T16:17:05Z')]);
  assert.deepEqual(heldStages(later.waivers), ['0', '1', '2', '3', '4']);
  // Joined the toolkit at Stage 5 from the start: counted as done, no card.
  const start = reconcile([], look({ md, start: new Set([key]) }), new Map(), NOW);
  assert.equal(start.raise.length, 0);
  assert.deepEqual(heldStages(start.waivers), []);
  assert.deepEqual(approvedStages(start.waivers), ['0', '1', '2', '3', '4']);
  // ... but the toolkit's human-pending mark always needs a person.
  assert.equal(reconcile([], look({ md: register([ADOPT_LINE], [PENDING_ROW]), start: new Set([key]) }), new Map(), NOW).raise.length, 1);
  assert.equal(needsApproval({ atStart: true, humanPending: false }), false);
});

test('a waiver only on a team branch raises its card early, but holds nothing until it is on main; gone and back are said', () => {
  const md = register([ADOPT_LINE]);
  const branch = reconcile([], look({ md, ref: 'ava/stage-5' }), new Map(), NOW);
  assert.equal(branch.raise.length, 1);
  assert.deepEqual([branch.waivers[0].onMain, branch.waivers[0].branches], [false, ['ava/stage-5']]);
  assert.deepEqual(heldStages(branch.waivers), []);
  const raised = branch.waivers.map((w) => ({ ...w, escalation: 'e1' }));
  // Merged: now on main, the same card (none raised again), and held.
  const merged = reconcile(raised, look({ md }), new Map(), NOW + 1);
  assert.equal(merged.raise.length, 0);
  assert.deepEqual(heldStages(merged.waivers), ['0', '1', '2', '3', '4']);
  // Taken out of PROJECT.md everywhere: gone, nothing held.
  const gone = reconcile(merged.waivers, look({ md: register() }), new Map(), NOW + 2);
  assert.equal(gone.gone.length, 1);
  assert.deepEqual(heldStages(gone.waivers), []);
  assert.equal(reconcile(gone.waivers, look({ md }), new Map(), NOW + 3).back.length, 1);
  assert.equal(newKeys(gone.waivers, look({ md })).length, 0);
});

const pending = (over: Partial<StageWaiver> = {}): StageWaiver => ({ key: 'adopt:5:x', kind: 'adopt', target: '5', stages: ['0', '1', '2', '3', '4'], reason: REASON, by: 'Ava', at: NOW, humanPending: true, atStart: false, onMain: true, branches: [], state: 'pending', escalation: 'e1', ...over });
const answered = (verdict: string, text: string, extra: Partial<NonNullable<CardAnswer['resolution']>> = {}): CardAnswer => ({ status: 'resolved', resolution: { verdict, text, by: 'Pat', at: NOW, ...extra } });

test("only Approve approves: Reject, a reply in other words or Noted leave the stages not done; a card the office closed is raised again", () => {
  assert.equal(answerApproves('approve', ''), true);
  assert.equal(answerApproves('reply', `Go with: ${APPROVE_OPTION}`), true);
  assert.equal(answerApproves('reply', 'Yes, approved for now'), true);
  assert.equal(answerApproves('reply', `Go with: ${REJECT_OPTION}`), false);
  assert.equal(answerApproves('reply', 'Finish Stage 3 first'), false);
  assert.equal(answerApproves('reject', ''), false);
  assert.equal(answerApproves('dismiss', ''), false);
  // ⭐ Reject picked (it only fills the reply box), then ✅ Approve, approving the recommendation: the words win, not approved.
  assert.equal(answerApproves('approve', `Go with: ${REJECT_OPTION}`), false);
  assert.equal(answerApproves('approve', 'No, finish Stage 3 first'), false);
  assert.equal(answerApproves('approve', `Go with: ${APPROVE_OPTION}`), true);
  const clash = settle([pending()], () => answered('approve', `Go with: ${REJECT_OPTION}`));
  assert.deepEqual([clash.waivers[0].state, clash.decided[0].approved], ['rejected', false]);
  assert.deepEqual(heldStages(clash.waivers), ['0', '1', '2', '3', '4']);
  const ok = settle([pending()], () => answered('reply', `Go with: ${APPROVE_OPTION}`));
  assert.deepEqual([ok.waivers[0].state, ok.waivers[0].decidedBy, ok.decided[0].approved], ['approved', 'Pat', true]);
  assert.deepEqual(heldStages(ok.waivers), []);
  const no = settle([pending()], () => answered('reply', 'Finish Stage 3 first'));
  assert.deepEqual([no.waivers[0].state, no.decided[0].approved], ['rejected', false]);
  assert.deepEqual(heldStages(no.waivers), ['0', '1', '2', '3', '4']);
  assert.equal(settle([pending()], () => ({ status: 'open' })).decided.length, 0);
  const auto = settle([pending()], () => answered('dismiss', 'Closed by the office', { auto: { kind: 'answered' } }));
  assert.equal(auto.waivers[0].escalation, undefined);
  assert.equal(auto.decided.length, 0);
  assert.equal(settle([pending()], () => undefined).waivers[0].escalation, undefined);
});

test('the card: who waived which stages, the reason, human-pending, urgent with Approve / Reject; the words told to the agent', () => {
  const c = waiverCard(pending({ sha: 'feed1234567' }));
  assert.equal(c.title, 'Ava waived Stages 0–4: approve / reject');
  assert.match(c.details, /gate-check --adopt 5 --reason/);
  assert.match(c.details, new RegExp(`Reason given: ${REASON}`));
  assert.match(c.details, /human-pending/);
  assert.match(c.details, /commit feed123\b/);
  assert.deepEqual(c.options, [APPROVE_OPTION, REJECT_OPTION]);
  assert.match(decisionText(pending(), true, 'Pat'), /approved your waiver of Stages 0–4 .*counts Stages 0–4 as done/);
  const no = decisionText(pending(), false, 'Pat');
  assert.match(no, /did not approve your waiver of Stages 0–4: take the `Adopted at stage: 5` line out of PROJECT\.md/);
  assert.match(no, /and the ✋ ASSUMED Decisions row\(s\) `--adopt` wrote with it/, 'the row --adopt wrote goes too: the Build hold doesn’t count it');
  assert.match(decisionText(pending({ kind: 'waive', target: '4', stages: ['4'] }), false, 'Pat'), /did not approve your waiver of Stage 4: take the waiver line out of PROJECT\.md/);
});

test('a mode line is a waiver too: Build type poc or an Entry mode that skips stages, set after intake, needs the Project Manager', () => {
  const md = register(['Build type: poc', 'Entry mode: requirements-driven — CONFIRMED 2026-12-18']);
  assert.deepEqual(
    registerWaivers(md).map((x) => [x.kind, x.target, x.stages.join(''), x.reason]),
    [
      ['mode', 'Build type', '0123467', 'poc'],
      ['mode', 'Entry mode', '7', 'requirements-driven'],
    ],
  );
  // gate-check's own readings: "poc → full" and a Build type naming full are a full build; a mode that skips nothing isn't a waiver.
  assert.deepEqual(registerWaivers(register(['Build type: poc → full (CR-01)'])), []);
  assert.deepEqual(registerWaivers(register(['Build type: full', 'Entry mode: poc'])), []);
  assert.deepEqual(registerWaivers(register(['Build type: poc — CONFIRMED (user, fullscreen kiosk)']))[0]?.stages.join(''), '0123467', 'fullscreen is not the word full');
  assert.deepEqual(registerWaivers(register(['Entry mode: migration (not greenfield)'])), []);
  assert.deepEqual(registerWaivers(register(['Entry mode: a la carte — audit only']))[0]?.stages.join(''), '01234567');
  assert.equal(entryModeToken('Answered: existing app change, small'), 'existing-app-change');
  assert.equal(entryModeToken('**Requirements** (no legacy)'), 'requirements-driven');
  assert.equal(entryModeToken('greenfield'), undefined);
  // Rewording the line is the same waiver; another mode is a new one.
  assert.equal(waiverKey(registerWaivers(register(['Build type: poc']))[0]), waiverKey(registerWaivers(register(['Build type: poc (quick demo)']))[0]));

  // Changed mid-project (after Stage 0 had rows): a card; set at intake: the project's shape, no card.
  const bt = register(['Build type: poc']);
  const key = waiverKey(registerWaivers(bt)[0]);
  const later = reconcile([], look({ md: bt }), new Map([[key, { by: 'Ava', sha: 'feed123', intake: false }]]), NOW);
  assert.deepEqual(later.raise.map((w) => [w.kind, w.by, w.atStart]), [['mode', 'Ava', false]]);
  assert.deepEqual(heldModeStages(later.waivers), ['0', '1', '2', '3', '4', '6', '7']);
  assert.deepEqual(heldStages(later.waivers), [], 'held as mode stages only');
  assert.deepEqual(approvedStages(later.waivers), [], 'a mode line never vouches for an ASSUMED row');
  const intake = reconcile([], look({ md: bt }), new Map([[key, { by: 'Ava', sha: 'feed123', intake: true }]]), NOW);
  assert.deepEqual([intake.raise.length, heldModeStages(intake.waivers).length], [0, 0]);
  const c = waiverCard(later.raise[0]);
  assert.equal(c.title, 'Ava waived Stages 0, 1, 2, 3, 4, 6 and 7: approve / reject');
  assert.match(c.details, /a change to PROJECT\.md's `Build type:` line, now `Build type: poc`/);
  assert.match(c.details, /A mode line carries no reason/);
  assert.match(c.details, /Reject, and Ava is asked to put the `Build type:` line back/);
  assert.match(decisionText(later.raise[0], false, 'Pat'), /put PROJECT\.md's `Build type:` line back to what it was/);

  // gate-play: a held mode stage's "not owed (mode: …)" reads as what gate-check found under it; other mode stages stay.
  const dash = [v('3', 'WAIVED', 'not owed (mode: Build type: poc) — skills/poc-build.md owes steps 1–9 · underlying check: PENDING'), v('7', 'WAIVED', 'not owed (mode: requirements-driven) — no legacy system')];
  assert.equal(holdWaivers(dash, ['3', '7']), dash, 'the agent-waiver list never holds a mode note');
  assert.deepEqual(holdWaivers(dash, [], ['3']).map((x) => x.status), ['PENDING', 'WAIVED']);
});


const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '', GIT_COMMITTER_DATE: '' } });
const commitAs = (dir: string, who: string, msg: string) => git(dir, '-c', `user.name=${who}`, '-c', 'user.email=agent@example.com', 'commit', '-qam', msg);

/** A project whose Lead adopts Stage 5 after the setup commit (on a branch first, then merged), and the office's seams faked. */
function project() {
  const dir = mkdtempSync(path.join(tmpdir(), 'stage-gate-'));
  git(dir, 'init', '-q', '-b', 'main');
  mkdirSync(path.join(dir, 'docs'));
  writeFileSync(path.join(dir, 'PROJECT.md'), register());
  writeFileSync(path.join(dir, 'docs', 'BUILD-LOG.md'), BUILD_LOG.split('\n').slice(0, 5).join('\n') + '\n');
  git(dir, 'add', '.');
  commitAs(dir, 'Setup', 'Project setup');
  return dir;
}

function fakeDeps(dataDir: string) {
  const cards = new Map<string, CardAnswer & { title: string; urgency: string; options: string[] }>();
  const told: { role?: string; text: string }[] = [];
  const goneCalls: [string, string | undefined][] = [];
  let changed = 0;
  const deps: StageGateDeps = {
    dataDir,
    git: runGit,
    now: () => NOW,
    raise: (_f, _w, ask) => {
      const id = `e${cards.size + 1}`;
      cards.set(id, { status: 'open', title: ask.title, urgency: ask.urgency, options: ask.options });
      return { id, role: 'lead-developer' };
    },
    card: (_f, id) => cards.get(id),
    gone: (_f, id, what) => void goneCalls.push([id, what]),
    tell: async (_f, role, text) => void told.push({ role, text }),
    changed: () => void changed++,
  };
  return { deps, cards, told, goneCalls, changed: () => changed };
}

test('end to end on a real repository: the branch adoption is a card for its author, holds once merged, and Approve releases it', async () => {
  const dir = project();
  const data = mkdtempSync(path.join(tmpdir(), 'stage-gate-data-'));
  const f = { id: 'travel-approval', dir };
  const { deps, cards, told, goneCalls } = fakeDeps(data);
  try {
    // The Lead's branch: gate-check --adopt 5 wrote the register line and the build log lines.
    git(dir, 'checkout', '-q', '-b', 'ava/stage-5');
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['## Toolkit position', '', ADOPT_LINE], [PENDING_ROW]));
    writeFileSync(path.join(dir, 'docs', 'BUILD-LOG.md'), BUILD_LOG + '\n');
    commitAs(dir, 'Ava (Mx Office Lead Developer)', 'PROJECT.md: adopt stage 5');
    git(dir, 'checkout', '-q', 'main');
    let rec = await lookFloor(deps, f);
    assert.equal(cards.size, 1, 'the card is raised while the waiver is still on the branch');
    const card = cards.get('e1')!;
    assert.equal(card.title, 'Ava waived Stages 0–4: approve / reject');
    assert.equal(card.urgency, 'urgent');
    assert.deepEqual([rec?.waivers[0].by, rec?.waivers[0].humanPending, rec?.waivers[0].onMain, rec?.waivers[0].branches], ['Ava', true, false, ['ava/stage-5']]);
    assert.deepEqual(heldFor(dir), []);
    // Merged to main: held, and the same card.
    git(dir, 'merge', '-q', '--ff-only', 'ava/stage-5');
    rec = await lookFloor(deps, f);
    assert.equal(cards.size, 1);
    assert.deepEqual(heldFor(dir), ['0', '1', '2', '3', '4']);
    // The Project Manager approves: the stages count as done, the agent is told, and the record says who.
    cards.set('e1', { ...card, ...answered('reply', `Go with: ${APPROVE_OPTION}`) });
    rec = await settleFloor(deps, f);
    assert.deepEqual([rec.waivers[0].state, rec.waivers[0].decidedBy], ['approved', 'Pat']);
    assert.deepEqual(heldFor(dir), []);
    assert.deepEqual(approvedFor(dir), ['0', '1', '2', '3', '4']);
    assert.equal(told.length, 1);
    assert.equal(told[0].role, 'lead-developer');
    assert.match(told[0].text, /approved your waiver of Stages 0–4/);
    // Kept on disk: a fresh read (the office restarted) has the decision.
    clearRecords();
    rec = await lookFloor(deps, f);
    assert.equal(rec?.waivers[0].state, 'approved');
    assert.equal(cards.size, 1);
    assert.equal(goneCalls.length, 0);
  } finally {
    dropHeld(dir);
    forgetScan(dir);
    clearRecords();
    rmSync(dir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test('end to end: a waiver in the first PROJECT.md is the project joining the toolkit (no card); gone and back mark the open card; a rejected one stays held until the line goes, and put back asks again', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'stage-gate-'));
  const data = mkdtempSync(path.join(tmpdir(), 'stage-gate-data-'));
  const f = { id: 'travel-approval', dir };
  const { deps, cards, goneCalls } = fakeDeps(data);
  try {
    git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Adopted at stage: 3 — joined with an approved design from the client']));
    git(dir, 'add', '.');
    commitAs(dir, 'Setup', 'Project setup');
    await lookFloor(deps, f);
    assert.equal(cards.size, 0);
    assert.deepEqual(heldFor(dir), []);
    // Later, an agent waives Stage 4 by hand: a card, and the PM doesn't approve.
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Adopted at stage: 3 — joined with an approved design from the client', 'Waived stage 4: the plan is in the tracker']));
    commitAs(dir, 'Ava (Mx Office Lead Developer)', 'waive 4');
    await lookFloor(deps, f);
    assert.equal(cards.get('e1')?.title, 'Ava waived Stage 4: approve / reject');
    assert.deepEqual(heldFor(dir), ['4']);
    // Taken out while the card is open: the card says so; put back: it asks again.
    const base = register(['Adopted at stage: 3 — joined with an approved design from the client']);
    writeFileSync(path.join(dir, 'PROJECT.md'), base);
    commitAs(dir, 'Ava (Mx Office Lead Developer)', 'take the waiver out');
    await lookFloor(deps, f);
    assert.deepEqual(heldFor(dir), []);
    assert.deepEqual(goneCalls, [['e1', "The waiver line is gone (or changed) in PROJECT.md on main and the team's branches"]]);
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Adopted at stage: 3 — joined with an approved design from the client', 'Waived stage 4: the plan is in the tracker']));
    commitAs(dir, 'Ava (Mx Office Lead Developer)', 'waive 4 again');
    await lookFloor(deps, f);
    assert.deepEqual(goneCalls.at(-1), ['e1', undefined]);
    assert.equal(cards.size, 1);
    // The PM doesn't approve: still held until the line goes.
    cards.set('e1', { ...cards.get('e1')!, ...answered('reject', 'Finish the plan') });
    await settleFloor(deps, f);
    assert.deepEqual(heldFor(dir), ['4']);
    writeFileSync(path.join(dir, 'PROJECT.md'), base);
    commitAs(dir, 'Ava (Mx Office Lead Developer)', 'take the waiver out for good');
    await lookFloor(deps, f);
    assert.deepEqual(heldFor(dir), []);
    // Answered already: its card isn't marked gone again.
    assert.equal(goneCalls.length, 2);
    // Put back after it was rejected: asked again, on a new card.
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Adopted at stage: 3 — joined with an approved design from the client', 'Waived stage 4: the plan is in the tracker']));
    commitAs(dir, 'Ava (Mx Office Lead Developer)', 'waive 4 a third time');
    await lookFloor(deps, f);
    assert.equal(cards.size, 2);
    assert.deepEqual(heldFor(dir), ['4']);
  } finally {
    dropHeld(dir);
    forgetScan(dir);
    clearRecords();
    rmSync(dir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test('end to end: Build type changed to poc after the planning stages began is a card and holds Stages 3 and 4; set at intake it is not', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'stage-gate-'));
  const data = mkdtempSync(path.join(tmpdir(), 'stage-gate-data-'));
  const f = { id: 'travel-approval', dir };
  const { deps, cards } = fakeDeps(data);
  const STAGE0 = '| 0 | Scope: the travel approval flow only | CONFIRMED 2026-12-18 | |';
  const dash = (status: string) => dashboardOf([v('P', 'PASS'), v('0', 'PASS'), ...['1', '2', '3', '4'].map((id) => v(id, status, status === 'WAIVED' ? 'not owed (mode: Build type: poc) — skills/poc-build.md owes steps 1–9 · underlying check: PENDING' : undefined)), v('5', 'MANUAL')]);
  try {
    git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Build type: full']));
    git(dir, 'add', '.');
    commitAs(dir, 'Setup', 'Project setup');
    // Set during intake (only Stage P rows so far): the project's shape.
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Build type: poc']));
    commitAs(dir, 'Iris (Mx Office Business Analyst)', 'intake: build type');
    await lookFloor(deps, f);
    assert.equal(cards.size, 0);
    assert.deepEqual(heldModesFor(dir), []);
    // Back to full, the planning stages begin, then a Lead makes it a POC again to skip the plan: a card, and held.
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Build type: full'], [STAGE0]));
    commitAs(dir, 'Iris (Mx Office Business Analyst)', 'scope; full build');
    await lookFloor(deps, f);
    writeFileSync(path.join(dir, 'PROJECT.md'), register(['Build type: poc (skip the plan for now)'], [STAGE0]));
    commitAs(dir, 'Ava (Mx Office Lead Developer)', 'build type poc');
    await lookFloor(deps, f);
    // The same mode as at intake, but put back after the planning began: not the project's start any more.
    assert.equal(cards.get('e1')?.title, 'Ava waived Stages 0, 1, 2, 3, 4, 6 and 7: approve / reject', 'the agent who put it back');
    assert.deepEqual(heldModesFor(dir), ['0', '1', '2', '3', '4', '6', '7']);
    const view = setupViewOf({ 'PROJECT.md': register(['Build type: poc'], [STAGE0]), 'index.html': dash('WAIVED') }, dir);
    assert.deepEqual(view.verdicts?.filter((x) => x.id === '3' || x.id === '4').map((x) => x.status), ['PENDING', 'PENDING'], 'the mode waiver of the plan doesn’t count while unapproved');
  } finally {
    dropHeld(dir);
    forgetScan(dir);
    clearRecords();
    rmSync(dir, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

const names = Object.fromEntries(ROLES.map((r) => [r.id, r.title.split(' ')[0]])) as Record<RoleId, string>;
const ctx = (over: Partial<PlaybookContext> = {}): PlaybookContext => ({ project: 'travel-approval', name: 'Sam', level: 4, lessons: '.ai-context/skills/project-lessons/SKILL.md', names, earlyDrafts: true, toolkit: { dir: 'C:/tk', sha: '7b4b4cf13b9f' }, ...over });

test('the Playbook: never adopt or waive past a gate yourself; whoever covers Management always escalates one at once', () => {
  assert.ok(stageGateLines('pm').some((l) => /always an escalation to the Project Manager, raised at once/.test(l)));
  assert.ok(!stageGateLines('lead-developer').some((l) => /always an escalation/.test(l)));
  assert.match(playbook('lead-developer', ctx()), /Never run `bin\/gate-check\.sh --adopt <stage>` or `--waive <stage>` to get past a gate/);
  assert.match(playbook('pm', ctx()), /any `--adopt` or `--waive` \(or a change to the `Build type:` \/ `Entry mode:` line\), by anyone on the team, is always an escalation/);
  for (const shape of Object.keys(SHAPES) as (keyof typeof SHAPES)[]) {
    const coverage = defaultCoverage(shape);
    assert.match(playbook(managerOf(coverage), ctx({ coverage })), /is always an escalation to the Project Manager/, shape);
  }
  assert.doesNotMatch(playbook('lead-developer', ctx({ toolkit: undefined })), /Stage waivers are the Project Manager/);
});
