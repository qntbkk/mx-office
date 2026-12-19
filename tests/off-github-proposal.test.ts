// Approving a standup proposal on a project that isn't on GitHub (local only, or Team Server alone:
// server/local-only.ts): the task is made and saved as for any approval, GitHub is never asked, and the
// dispatch settles at once with no issue, so the approval completes: the Lead is told once, the Coordinator
// hears it, a hands-on card is raised, the audit has it. And on any project, an approval that is durable but
// whose issue is unclear is announced once, when it's made, never again when the card is settled later; a
// card stuck from before is cleared with Record as task (Create it) or Abandon, and a restart off GitHub settles
// what an earlier run left in flight or unclear by the office's own refusal of gh (announced once, GitHub never
// searched). The Lead hears an approved piece of work as its hand-over (proposal-handover.ts) rather than a note. The
// Lead's standup question says an approval comes back to it as a task there. Fake floors, no agents, no GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AuditInput } from '../src/shared/audit.js';
import type { Proposal } from '../src/shared/roster/types.js';
import { useAudit } from '../src/server/audit/index.js';
import { LOCAL_ONLY_TEXT, forgetLocalOnly } from '../src/server/local-only.js';
import { personAct } from '../src/server/roster/dispatch-person.js';
import { OFF_GITHUB_NOTE } from '../src/server/roster/proposal-issue.js';
import { rosterFor } from '../src/server/roster/index.js';
import { dispatchView } from '../src/server/http/routes/dispatch.js';
import { standupPrompt } from '../src/server/roster/prompts.js';
import { compilePage } from '../src/server/roster/standup.js';
import { FakeFloor, crashAndRestart, failWritesFrom, office, records, type Office } from './dispatch-helpers.js';

const events: AuditInput[] = [];
useAudit({ append: (e: AuditInput) => (events.push(e), { ...e, id: String(events.length), at: Date.now(), prev: '', hash: '' }) } as never);
const decided = (id: string) => events.filter((e) => e.action === 'proposal.decide' && e.target?.id === id);

/** The project's agent-office.project.json: off GitHub (`teamServer`: on Team Server alone), or on GitHub. */
function project(floor: FakeFloor, off: 'machine' | 'teamserver' | false) {
  writeFileSync(path.join(floor.dir, 'agent-office.project.json'), JSON.stringify(off ? { localOnly: true, ...(off === 'teamserver' ? { teamServer: { appId: 'app-1', remote: 'teamserver' } } : {}) } : {}));
  forgetLocalOnly();
}

/** A floor with one pending proposal of `kind` from the Lead Developer, on disk. */
function proposed(off: 'machine' | 'teamserver' | false, kind: Proposal['kind'] = 'task') {
  const floor = new FakeFloor();
  project(floor, off);
  const o = office(floor);
  const id = `p-${Math.random().toString(36).slice(2, 8)}`;
  const p: Proposal = { id, standup: '2026-10-15', role: 'lead-developer', team: 'dev' as Proposal['team'], by: 'Ada', kind, title: 'Add CSV export', detail: 'Users want it.', status: 'pending' };
  o.roster.data(floor.id).proposals.push(p);
  o.roster.flush();
  return { floor, o, id };
}
const prop = (o: Office, floor: FakeFloor) => o.roster.data(floor.id).proposals[0];
const owed = (o: Office, floor: FakeFloor) => o.roster.relays.owed(floor.id, 'lead-developer');
/** How the Lead hears an approval: its note, or off GitHub for work (not a hands-on action) the hand-over (proposal-handover.ts), never both. */
const leadHears = (o: Office, floor: FakeFloor) => owed(o, floor).length + (prop(o, floor).handover ? 1 : 0);
const handsOn = (o: Office, floor: FakeFloor, id: string) => o.roster.data(floor.id).escalations.filter((e) => e.from?.kind === 'proposal' && e.from.key === id);

/** Approved and saved, then the office stopped before its dispatch settled (still in flight on disk); the office started again. */
async function stopped(off: 'machine' | 'teamserver' | false, kind: Proposal['kind'] = 'task') {
  const { floor, o, id } = proposed(off, kind);
  failWritesFrom(o, 3);
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  const o2 = crashAndRestart(floor, o);
  await o2.roster.dispatch.ready(floor.id);
  return { floor, o: o2, id };
}

/**
 * A card stuck from before: stopped as above, its restart while the project was still on GitHub left it
 * outcome-unknown (no issue found by its marker), and the project is off GitHub now. Never announced.
 */
async function stuck(kind: Proposal['kind'] = 'task') {
  const s = await stopped('machine', kind);
  project(s.floor, false);
  await s.o.roster.reconcile();
  project(s.floor, 'machine');
  return s;
}

test('off GitHub: approving makes the task and settles with no issue, never asking GitHub; Lead told once, Coordinator queued, hands-on card, audited', async () => {
  const { floor, o, id } = proposed('machine', 'human-action');
  let asked = 0;
  o.roster.deps.makeIssue = async () => (asked++, { number: 99 });
  assert.equal(await o.roster.standups.decide(floor, id, 'approve', 'Keith'), undefined);
  assert.equal(asked, 0, 'no issue maker (no gh) at all');
  const p = prop(o, floor);
  assert.equal(p.status, 'approved');
  assert.deepEqual(p.issue, { offGitHub: true });
  assert.match(String(p.taskId), /^tsk_[0-9A-Z]{26}$/);
  assert.equal(p.decidedBy, 'Keith');
  const [rec] = records(o, floor);
  assert.equal(rec.state, 'submitted');
  assert.equal(rec.history.at(-1)!.note, `not on GitHub: no issue; the work is task ${p.taskId}`);
  assert.equal(o.roster.dispatch.unsettled(floor.id).length, 0, 'no card in Needs you');
  assert.equal(owed(o, floor).length, 1);
  assert.match(owed(o, floor)[0], /APPROVED \(this project isn't on GitHub: no issue; the work is task tsk_/);
  assert.deepEqual(o.roster.data(floor.id).outbox.decisions, [id]);
  assert.equal(handsOn(o, floor, id).length, 1);
  assert.match(handsOn(o, floor, id)[0].details, /isn't on GitHub: no issue was made/);
  assert.equal(decided(id).length, 1);
  assert.match(decided(id)[0].summary, /Approved the proposal “Add CSV export” \(not on GitHub: no issue\)/);
  assert.match(compilePage({ id: '2026-10-15', date: '2026-10-15', startedAt: 0, by: 'Keith', status: 'compiled', waiting: [], reports: [{ role: 'lead-developer', name: 'Ada', source: 'live', done: [], next: [], blockers: [] }], proposalIds: [id] }, [p], 2, 'Probe', []), /approved by Keith \(not on GitHub, no issue: task tsk_/);
});

test('off GitHub on Team Server alone, and a project that went off GitHub between the look and the call: settled, never unclear', async () => {
  const ts = proposed('teamserver');
  assert.equal(await ts.o.roster.standups.decide(ts.floor, ts.id, 'approve', 'Keith'), undefined);
  assert.equal(ts.o.issues.length, 0);
  assert.equal(records(ts.o, ts.floor)[0].state, 'submitted');
  assert.equal(leadHears(ts.o, ts.floor), 1);
  // The office's own refusal (github.ts) is conclusive too: no issue exists and none ever will.
  const late = proposed(false);
  late.o.roster.deps.makeIssue = async () => ({ error: LOCAL_ONLY_TEXT });
  assert.equal(await late.o.roster.standups.decide(late.floor, late.id, 'approve', 'Keith'), undefined);
  assert.equal(records(late.o, late.floor)[0].state, 'submitted');
  assert.deepEqual(prop(late.o, late.floor).issue, { offGitHub: true });
  assert.equal(decided(late.id).length, 1);
  // A GitHub project's other gh errors stay unclear (below): only the office's refusal is conclusive.
});

test('GitHub, outcome unknown: the person gets the warning and the Lead is told once; linking the issue later doesn’t tell it again', async () => {
  const { floor, o, id } = proposed(false, 'human-action');
  o.roster.deps.makeIssue = async () => ({ error: 'HTTP 502' });
  assert.match(String(await o.roster.standups.decide(floor, id, 'approve', 'Keith')), /Couldn't confirm the issue was made/);
  const [unk] = records(o, floor);
  assert.equal(unk.state, 'outcome-unknown');
  assert.equal(prop(o, floor).status, 'approved');
  assert.equal(owed(o, floor).length, 1);
  assert.match(owed(o, floor)[0], /APPROVED \(Keith\)/);
  assert.deepEqual(o.roster.data(floor.id).outbox.decisions, [id]);
  assert.equal(handsOn(o, floor, id).length, 1);
  assert.equal(decided(id).length, 1);
  assert.match(decided(id)[0].summary, /its issue not confirmed yet/);
  assert.deepEqual(await personAct(o.roster, floor, unk.id, 'link-issue', 'Keith', { issue: 12 }), {});
  assert.equal(prop(o, floor).issue?.number, 12);
  assert.equal(owed(o, floor).length, 1, 'not announced twice');
  assert.equal(decided(id).length, 1);
  assert.equal(handsOn(o, floor, id).length, 1);
  // Create it on another unclear one: one new attempt, still announced once.
  const again = proposed(false);
  again.o.roster.deps.makeIssue = async () => ({ error: 'timed out' });
  await again.o.roster.standups.decide(again.floor, again.id, 'approve', 'Keith');
  again.o.roster.deps.makeIssue = async () => ({ number: 8, url: 'https://github.com/o/r/issues/8' });
  assert.deepEqual(await personAct(again.o.roster, again.floor, records(again.o, again.floor)[0].id, 'create-issue', 'Keith'), {});
  assert.equal(prop(again.o, again.floor).issue?.number, 8);
  assert.equal(owed(again.o, again.floor).length, 1);
  assert.equal(decided(again.id).length, 1);
});

test('a card stuck from before (approved, never announced): Check GitHub says to record it, no issue can be linked; Record as task settles with no gh and announces once', async () => {
  // The office stopped after the approval was saved and before the dispatch settled: nothing told survives.
  const { floor, o: o2, id } = await stuck();
  const [rec] = records(o2, floor);
  assert.equal(rec.state, 'outcome-unknown');
  assert.equal(prop(o2, floor).status, 'approved');
  assert.equal(prop(o2, floor).announcedRev, undefined);
  assert.equal(owed(o2, floor).length, 0);
  const before = decided(id).length;
  assert.match(String((await personAct(o2.roster, floor, rec.id, 'check', 'Keith')).note), /isn't on GitHub.*Record as task \(no issue\)/);
  assert.equal(records(o2, floor)[0].state, 'outcome-unknown', 'Check changes nothing');
  // A number typed in (a pasted placeholder, a made-up one) would be a false link: refused, nothing changed.
  assert.match(String((await personAct(o2.roster, floor, rec.id, 'link-issue', 'Keith', { issue: 123 })).error), /isn't on GitHub, so there is no issue to link/);
  assert.equal(records(o2, floor)[0].state, 'outcome-unknown');
  assert.equal(prop(o2, floor).issue, undefined);
  assert.deepEqual(await personAct(o2.roster, floor, rec.id, 'create-issue', 'Keith'), {});
  assert.equal(o2.issues.length, 0);
  const all = records(o2, floor);
  assert.equal(all.find((x) => x.id === rec.id)!.state, 'person-chose-resend');
  assert.equal(all.find((x) => x.id !== rec.id)!.state, 'submitted');
  assert.equal(o2.roster.dispatch.unsettled(floor.id).length, 0);
  assert.deepEqual(prop(o2, floor).issue, { offGitHub: true });
  assert.equal(prop(o2, floor).decidedBy, 'Keith');
  assert.equal(leadHears(o2, floor), 1);
  assert.deepEqual(o2.roster.data(floor.id).outbox.decisions, [id]);
  assert.equal(decided(id).length, before + 1);
});

test('the card’s view says the project is off GitHub (the card then offers Record as task / Abandon), and says nothing on GitHub', async () => {
  const { floor, o } = await stuck();
  const cfg = {};
  rosterFor(cfg, () => o.roster);
  const v = await dispatchView({ cfg } as never, floor.id, true);
  assert.equal(v.unsettled.length, 1);
  assert.equal(v.offGitHub, true);
  project(floor, false);
  assert.equal((await dispatchView({ cfg } as never, floor.id, true)).offGitHub, undefined);
});

test('a card stuck from before, abandoned: the approval and its task stay, and everyone hears it once (with the hands-on card)', async () => {
  const { floor, o: o2, id } = await stuck('human-action');
  const [rec] = records(o2, floor);
  assert.equal(rec.state, 'outcome-unknown');
  assert.equal(owed(o2, floor).length, 0);
  const before = decided(id).length;
  assert.deepEqual(await personAct(o2.roster, floor, rec.id, 'abandon', 'Keith'), {});
  assert.equal(records(o2, floor)[0].state, 'person-abandoned');
  assert.equal(o2.roster.dispatch.unsettled(floor.id).length, 0);
  const p = prop(o2, floor);
  assert.equal(p.status, 'approved');
  assert.match(String(p.taskId), /^tsk_/);
  assert.deepEqual(p.issue, { offGitHub: true });
  assert.equal(p.decidedBy, 'Keith');
  assert.equal(owed(o2, floor).length, 1);
  assert.match(owed(o2, floor)[0], /APPROVED \(this project isn't on GitHub: no issue; the work is task tsk_/);
  assert.deepEqual(o2.roster.data(floor.id).outbox.decisions, [id]);
  assert.equal(handsOn(o2, floor, id).length, 1);
  assert.equal(decided(id).length, before + 1);
  assert.equal(p.announcedRev, rec.answerRev);
});

test('GitHub, outcome unknown, abandoned: already told when approved, so not told again', async () => {
  const { floor, o, id } = proposed(false, 'human-action');
  o.roster.deps.makeIssue = async () => ({ error: 'HTTP 502' });
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  const [unk] = records(o, floor);
  assert.equal(owed(o, floor).length, 1);
  assert.equal(decided(id).length, 1);
  assert.deepEqual(await personAct(o.roster, floor, unk.id, 'abandon', 'Keith'), {});
  assert.equal(records(o, floor)[0].state, 'person-abandoned');
  assert.equal(prop(o, floor).status, 'approved');
  assert.equal(prop(o, floor).issue, undefined, 'on GitHub an abandoned card says nothing about the issue');
  assert.equal(owed(o, floor).length, 1, 'not announced twice');
  assert.deepEqual(o.roster.data(floor.id).outbox.decisions, [id]);
  assert.equal(handsOn(o, floor, id).length, 1);
  assert.equal(decided(id).length, 1);
});

test('failed: the approval couldn’t be saved → the proposal stays pending and nobody is told', async () => {
  const { floor, o, id } = proposed('machine', 'human-action');
  o.roster.file(floor.id).flushCritical = () => Promise.reject(new Error('disk full'));
  assert.match(String(await o.roster.standups.decide(floor, id, 'approve', 'Keith')), /approval couldn't be saved/);
  const p = prop(o, floor);
  assert.equal(p.status, 'pending');
  assert.equal(p.decidedBy, undefined);
  assert.equal(owed(o, floor).length, 0);
  assert.deepEqual(o.roster.data(floor.id).outbox.decisions, []);
  assert.equal(handsOn(o, floor, id).length, 0);
  assert.equal(decided(id).length, 0);
  // It can be approved again once the disk is back.
  delete (o.roster.file(floor.id) as { flushCritical?: unknown }).flushCritical;
  assert.equal(await o.roster.standups.decide(floor, id, 'approve', 'Keith'), undefined);
  assert.equal(prop(o, floor).status, 'approved');
  assert.equal(owed(o, floor).length, 1);
  assert.equal(decided(id).length, 1);
});

test('restart off GitHub: an approval left in flight settles with no issue, GitHub never searched, and everyone hears it once', async () => {
  for (const off of ['machine', 'teamserver'] as const) {
    const { floor, o, id } = await stopped(off, 'human-action');
    assert.equal(records(o, floor)[0].state, 'in-flight');
    let searched = 0;
    o.roster.deps.findIssue = async () => (searched++, null);
    const before = decided(id).length;
    const changed = await o.roster.reconcile();
    assert.equal(searched, 0, 'no search off GitHub');
    const [rec] = records(o, floor);
    assert.deepEqual(changed, [{ id: rec.id, from: 'in-flight', to: 'submitted' }]);
    const p = prop(o, floor);
    assert.equal(rec.confirmedBy, 'system');
    assert.equal(rec.history.at(-1)!.note, `${OFF_GITHUB_NOTE}; the work is task ${p.taskId}`);
    assert.equal(o.roster.dispatch.unsettled(floor.id).length, 0, 'no card in Needs you');
    assert.equal(p.status, 'approved');
    assert.deepEqual(p.issue, { offGitHub: true });
    assert.equal(owed(o, floor).length, 1);
    assert.match(owed(o, floor)[0], /APPROVED \(this project isn't on GitHub: no issue; the work is task tsk_/);
    assert.deepEqual(o.roster.data(floor.id).outbox.decisions, [id]);
    assert.equal(handsOn(o, floor, id).length, 1);
    assert.equal(decided(id).length, before + 1);
    // Started again: nothing left to settle, nobody told twice.
    const o2 = crashAndRestart(floor, o);
    assert.deepEqual(await o2.roster.reconcile(), []);
    assert.equal(decided(id).length, before + 1);
  }
});

test('restart off GitHub: a card left unclear by the office’s own refusal of gh is settled and announced once; any other unclear card stays', async () => {
  const { floor, o, id } = await stopped('teamserver');
  // An earlier build asked gh, which the office refused: outcome-unknown, "may or may not exist".
  await o.roster.dispatch.settle(floor.id, records(o, floor)[0], 'outcome-unknown', { note: `gh said: ${LOCAL_ONLY_TEXT} (the issue may or may not exist)` });
  const o2 = crashAndRestart(floor, o);
  await o2.roster.dispatch.ready(floor.id);
  let searched = 0;
  o2.roster.deps.findIssue = async () => (searched++, null);
  const before = decided(id).length;
  const [rec] = records(o2, floor);
  assert.deepEqual(await o2.roster.reconcile(), [{ id: rec.id, from: 'outcome-unknown', to: 'submitted' }]);
  assert.equal(searched, 0);
  assert.equal(records(o2, floor)[0].history.at(-1)!.note, `${OFF_GITHUB_NOTE}; the work is task ${prop(o2, floor).taskId}`);
  assert.deepEqual(prop(o2, floor).issue, { offGitHub: true });
  assert.equal(leadHears(o2, floor), 1);
  assert.equal(decided(id).length, before + 1);
  // Unclear for another reason (found nothing while on GitHub): the person still decides it.
  const other = await stuck();
  const o3 = crashAndRestart(other.floor, other.o);
  await o3.roster.dispatch.ready(other.floor.id);
  assert.deepEqual(await o3.roster.reconcile(), []);
  assert.equal(records(o3, other.floor)[0].state, 'outcome-unknown');
  assert.equal(owed(o3, other.floor).length, 0);
});

test('restart on GitHub: an issue left in flight is searched for as before, and a refusal note settles nothing there', async () => {
  const { floor, o } = await stopped(false);
  let searched = 0;
  o.roster.deps.findIssue = async () => (searched++, null);
  const [rec] = records(o, floor);
  assert.deepEqual(await o.roster.reconcile(), [{ id: rec.id, from: 'in-flight', to: 'outcome-unknown' }]);
  assert.equal(searched, 1);
  assert.match(String(records(o, floor)[0].history.at(-1)!.note), /GitHub search can lag/);
  await o.roster.dispatch.settle(floor.id, records(o, floor)[0], 'outcome-unknown', { note: `gh said: ${LOCAL_ONLY_TEXT} (the issue may or may not exist)` });
  const o2 = crashAndRestart(floor, o);
  await o2.roster.dispatch.ready(floor.id);
  assert.deepEqual(await o2.roster.reconcile(), []);
  assert.equal(records(o2, floor)[0].state, 'outcome-unknown');
});

test('the standup question: off GitHub an approved proposal becomes a task, with no issue; on GitHub an issue', () => {
  const off = standupPrompt('lead-developer', '2026-10-15', '2026-10-15 09:00', '', true);
  assert.match(off, /approved ones \(and those your team may decide itself\) come back to you as a task, one at a time, except a human-action, which becomes a hands-on card for a person; this project is not on GitHub, so no issue is made\./);
  assert.doesNotMatch(off, /GitHub issues/);
  assert.match(standupPrompt('lead-developer', '2026-10-15', '2026-10-15 09:00'), /approved ones become GitHub issues for your team\./);
});
