// Approving a standup proposal on a project that isn't on GitHub (local only, or Team Server alone:
// server/local-only.ts): the task is made and saved as for any approval, GitHub is never asked, and the
// dispatch settles at once with no issue, so the approval completes: the Lead is told once, the Coordinator
// hears it, a hands-on card is raised, the audit has it. And on any project, an approval that is durable but
// whose issue is unclear is announced once, when it's made, never again when the card is settled later; a
// card stuck from before is cleared with Create it. Fake floors, no agents, no GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AuditInput } from '../src/shared/audit.js';
import type { Proposal } from '../src/shared/roster/types.js';
import { useAudit } from '../src/server/audit/index.js';
import { LOCAL_ONLY_TEXT, forgetLocalOnly } from '../src/server/local-only.js';
import { personAct } from '../src/server/roster/dispatch-person.js';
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
const handsOn = (o: Office, floor: FakeFloor, id: string) => o.roster.data(floor.id).escalations.filter((e) => e.from?.kind === 'proposal' && e.from.key === id);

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
  assert.equal(owed(ts.o, ts.floor).length, 1);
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

test('a card stuck from before (approved, never announced): Check GitHub says to Create it; Create it settles with no gh and announces once', async () => {
  const { floor, o, id } = proposed('machine');
  // The office stopped after the approval was saved and before the dispatch settled: nothing told survives.
  failWritesFrom(o, 3);
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  const o2 = crashAndRestart(floor, o);
  await o2.roster.reconcile();
  const [rec] = records(o2, floor);
  assert.equal(rec.state, 'outcome-unknown');
  assert.equal(prop(o2, floor).status, 'approved');
  assert.equal(prop(o2, floor).announcedRev, undefined);
  assert.equal(owed(o2, floor).length, 0);
  const before = decided(id).length;
  assert.match(String((await personAct(o2.roster, floor, rec.id, 'check', 'Keith')).note), /isn't on GitHub.*Create it/);
  assert.equal(records(o2, floor)[0].state, 'outcome-unknown', 'Check changes nothing');
  assert.deepEqual(await personAct(o2.roster, floor, rec.id, 'create-issue', 'Keith'), {});
  assert.equal(o2.issues.length, 0);
  const all = records(o2, floor);
  assert.equal(all.find((x) => x.id === rec.id)!.state, 'person-chose-resend');
  assert.equal(all.find((x) => x.id !== rec.id)!.state, 'submitted');
  assert.equal(o2.roster.dispatch.unsettled(floor.id).length, 0);
  assert.deepEqual(prop(o2, floor).issue, { offGitHub: true });
  assert.equal(prop(o2, floor).decidedBy, 'Keith');
  assert.equal(owed(o2, floor).length, 1);
  assert.deepEqual(o2.roster.data(floor.id).outbox.decisions, [id]);
  assert.equal(decided(id).length, before + 1);
});

test('a card stuck from before, abandoned: the approval and its task stay, and everyone hears it once (with the hands-on card)', async () => {
  const { floor, o, id } = proposed('machine', 'human-action');
  failWritesFrom(o, 3);
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  const o2 = crashAndRestart(floor, o);
  await o2.roster.reconcile();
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
