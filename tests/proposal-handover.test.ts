// Approved work handed to its Lead on a project that isn't on GitHub (server/roster/proposal-handover.ts): there is
// no issue to be the hand-over, so approving a proposal of a work kind types its title, detail and task line to the
// Lead that proposed it (a durable dispatch, held for its turn, waiting while it isn't at work), once per approval,
// and once typed makes it the Lead's task on top of what it was on (that task carries on afterwards, never
// superseded), ending through the normal outcomes (`task done`). The same for one the team may decide itself (`auto`),
// one at a time per Lead. The hand-over is how the Lead hears it (no decision note on top). A refused hand-over is
// tried again after a back-off, said once, never every minute. Abandon on a leftover card hands nothing over; Record
// as task does, even for an approval told before. Not for a hands-on action (its card is the person's) or on GitHub
// (the issue is). And off GitHub a number in a task's text never makes it a task about an issue; on GitHub every
// reference still does, as before. Fake floors, no agents, no GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AuditInput } from '../src/shared/audit.js';
import type { Proposal } from '../src/shared/roster/types.js';
import { useAudit } from '../src/server/audit/index.js';
import { forgetLocalOnly } from '../src/server/local-only.js';
import type { Standup } from '../src/shared/roster/types.js';
import { HANDOVER_WARN_AFTER, handoverRef, retryIn } from '../src/server/roster/proposal-handover.js';
import { assignmentFrom } from '../src/server/roster/resume.js';
import { personAct } from '../src/server/roster/dispatch-person.js';
import { FakeFloor, clock, crashAndRestart, failWritesFrom, office, records, settle, type Office } from './dispatch-helpers.js';
import { until } from './wait.js';

const events: AuditInput[] = [];
useAudit({ append: (e: AuditInput) => (events.push(e), { ...e, id: String(events.length), at: Date.now(), prev: '', hash: '' }) } as never);
const handed = (id: string) => events.filter((e) => e.action === 'proposal.handover' && e.target?.id === id);

/** The project's agent-office.project.json: off GitHub (local only), or on GitHub. */
function project(floor: FakeFloor, off: boolean) {
  writeFileSync(path.join(floor.dir, 'agent-office.project.json'), JSON.stringify(off ? { localOnly: true } : {}));
  forgetLocalOnly();
}

const LEAD = 'w-ada';

/** The Lead Developer at its desk (`status`), as worker w-ada. */
function hire(o: Office, floor: FakeFloor, status: 'idle' | 'working' | 'exited' = 'idle') {
  floor.add(LEAD, 'Ada', status);
  const d = o.roster.data(floor.id);
  d.members['lead-developer'] = { ...d.members['lead-developer'], name: 'Ada', phase: 'active', workerId: LEAD };
}

/** A floor with one pending proposal of `kind` from the Lead Developer, on disk; the Lead at work unless `away`. */
function proposed(off: boolean, kind: Proposal['kind'] = 'task', away = false) {
  const floor = new FakeFloor();
  project(floor, off);
  const o = office(floor);
  if (!away) hire(o, floor);
  const id = `p-${Math.random().toString(36).slice(2, 8)}`;
  const p: Proposal = { id, standup: '2026-10-15', role: 'lead-developer', team: 'dev' as Proposal['team'], by: 'Ada', kind, title: 'Add CSV export', detail: 'Users want the order list as a CSV file (see #123 in the old tracker).', status: 'pending' };
  o.roster.data(floor.id).proposals.push(p);
  o.roster.flush();
  return { floor, o, id };
}
const prop = (o: Office, floor: FakeFloor) => o.roster.data(floor.id).proposals[0];
const lead = (o: Office, floor: FakeFloor) => o.roster.data(floor.id).members['lead-developer'];
const toLead = (floor: FakeFloor) => floor.prompts.filter((x) => x.id === LEAD && x.text.includes('Approved proposal: Add CSV export'));
const handovers = (o: Office, floor: FakeFloor, id: string) => records(o, floor).filter((r) => r.decision === handoverRef(id));

test('off GitHub: approving a task hands it to the Lead once, as its task (title, detail, task line, do it now)', async () => {
  const { floor, o, id } = proposed(true);
  assert.equal(await o.roster.standups.decide(floor, id, 'approve', 'Keith'), undefined);
  const p = prop(o, floor);
  assert.match(String(p.taskId), /^tsk_[0-9A-Z]{26}$/);
  const [typed, ...more] = toLead(floor);
  assert.equal(more.length, 0);
  assert.match(typed.text, /^Approved proposal: Add CSV export\n\nUsers want the order list as a CSV file/);
  assert.match(typed.text, /approved by Keith: do it now; say `task done` and what you delivered in one line when it's finished/);
  assert.match(typed.text, /isn't on GitHub, so there is no issue/);
  assert.ok(typed.text.includes(`\nTask: ${p.taskId}\n`), 'the approval’s own task, by its line');
  assert.match(typed.text, /\[office answer dsp_\w+ · proposal-task:p-\w+ rev 1, PROPOSAL-p-\w+ rev 1\]$/);
  const [rec] = handovers(o, floor, id);
  assert.equal(rec.workerId, LEAD);
  assert.deepEqual(rec.covers, [{ decision: `proposal:${id}`, answerRev: p.answerRev }]);
  assert.equal(rec.task?.taskId, p.taskId);
  assert.deepEqual(p.handover && { rev: p.handover.rev, by: p.handover.by, dispatchId: p.handover.dispatchId }, { rev: p.answerRev, by: 'Keith', dispatchId: rec.id });
  // The Lead's task in the task book: the proposal's task, no issue (the '#123' in its detail is no issue here).
  const t = lead(o, floor).task!;
  assert.equal(t.text, 'Approved proposal: Add CSV export');
  assert.equal(t.taskId, p.taskId);
  assert.equal(t.issue, undefined);
  assert.match(String(t.executionId), /^exe_/);
  assert.equal(o.roster.tasks.ids.of(floor.id).get(floor.id, p.taskId!)?.issue, undefined);
  assert.equal(handed(id).length, 1);
  // The hand-over is how the Lead hears it: no decision note queued on top (it would drown the Lead's `task done`).
  assert.deepEqual(o.roster.relays.owed(floor.id, 'lead-developer'), []);
  assert.deepEqual(o.roster.data(floor.id).outbox.decisions, [id], 'the Coordinator still hears it');
  // Announced again (an applier, the minute's look): never handed twice.
  await o.roster.standups.announce(floor, p, 'approve', 'Keith', undefined, p.answerRev);
  o.roster.tick();
  await settle();
  assert.equal(toLead(floor).length, 1);
  assert.equal(handovers(o, floor, id).length, 1);
  assert.equal(handed(id).length, 1);
});

test('off GitHub: the handed task ends through the normal outcomes: the Lead says task done', async () => {
  const { floor, o, id } = proposed(true, 'scope');
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  const w = floor.worker(LEAD)!;
  assert.equal(o.roster.tasks.current(floor, w), 'Approved proposal: Add CSV export');
  assert.equal(o.roster.tasks.finished(floor, w), undefined, 'open until the Lead says so');
  (floor as FakeFloor & { lastWords: () => string }).lastWords = () => 'CSV export is in. task done';
  assert.match(String(o.roster.tasks.finished(floor, w)), /task done/);
  assert.equal(lead(o, floor).task?.pending?.kind, 'claimed');
  assert.equal(lead(o, floor).task?.taskId, prop(o, floor).taskId);
});

test('no hand-over for a hands-on action (its card is the person’s) or on a GitHub project (the issue is the hand-over)', async () => {
  const hands = proposed(true, 'human-action');
  await hands.o.roster.standups.decide(hands.floor, hands.id, 'approve', 'Keith');
  assert.equal(toLead(hands.floor).length, 0);
  assert.equal(prop(hands.o, hands.floor).handover, undefined);
  assert.equal(handovers(hands.o, hands.floor, hands.id).length, 0);
  assert.equal(hands.o.roster.data(hands.floor.id).escalations.filter((e) => e.from?.key === hands.id).length, 1, 'its hands-on card instead');
  const gh = proposed(false);
  await gh.o.roster.standups.decide(gh.floor, gh.id, 'approve', 'Keith');
  assert.equal(prop(gh.o, gh.floor).issue?.number, 7);
  assert.equal(gh.o.issues.length, 1);
  assert.equal(toLead(gh.floor).length, 0);
  assert.equal(prop(gh.o, gh.floor).handover, undefined);
  assert.equal(handed(gh.id).length, 0);
});

test('off GitHub: a Lead mid-turn gets it after its turn (held, durable); one not at work gets it once it is back', async () => {
  const busy = proposed(true, 'design', true);
  hire(busy.o, busy.floor, 'working');
  await busy.o.roster.standups.decide(busy.floor, busy.id, 'approve', 'Keith');
  assert.equal(toLead(busy.floor).length, 0, 'never into a turn under way');
  assert.equal(handovers(busy.o, busy.floor, busy.id)[0].state, 'held');
  assert.equal(busy.o.roster.delivery.heldFor(LEAD, busy.floor.id), 1);
  assert.equal(lead(busy.o, busy.floor).task, undefined, 'not its task while it waits');
  busy.floor.set(LEAD, 'idle');
  await until(() => toLead(busy.floor).length === 1, 'the held hand-over typed');
  assert.equal(lead(busy.o, busy.floor).task?.taskId, prop(busy.o, busy.floor).taskId, 'its task once typed');
  // Not at work (never hired): it waits, on disk, through a restart, for the minute's look once the Lead is back.
  const away = proposed(true, 'client-milestone', true);
  await away.o.roster.standups.decide(away.floor, away.id, 'approve', 'Keith');
  assert.equal(prop(away.o, away.floor).handover?.dispatchId, undefined);
  assert.equal(handovers(away.o, away.floor, away.id).length, 0);
  away.o.roster.tick();
  await settle();
  assert.equal(handovers(away.o, away.floor, away.id).length, 0, 'still waiting');
  away.o.roster.flush();
  const o2 = crashAndRestart(away.floor, away.o);
  assert.equal(prop(o2, away.floor).handover?.rev, 1);
  hire(o2, away.floor);
  o2.roster.tick();
  await until(() => toLead(away.floor).length === 1, 'the waiting hand-over typed');
  await until(() => !!prop(o2, away.floor).handover?.dispatchId, 'its dispatch noted');
  assert.equal(lead(o2, away.floor).task?.taskId, prop(o2, away.floor).taskId);
  o2.roster.tick();
  await settle();
  assert.equal(toLead(away.floor).length, 1, 'once');
  assert.equal(handed(away.id).length, 1);
});

test('off GitHub: a hand-over written before a restart lost the roster’s note of it is never typed again', async () => {
  const { floor, o, id } = proposed(true);
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  const rec = handovers(o, floor, id)[0];
  // The office stopped after the dispatch was written, before the roster saved that it was handed.
  delete prop(o, floor).handover!.dispatchId;
  o.roster.flush();
  const o2 = crashAndRestart(floor, o);
  o2.roster.tick();
  await until(() => prop(o2, floor).handover?.dispatchId === rec.id, 'the written dispatch taken as the hand-over');
  await settle();
  assert.equal(toLead(floor).length, 1);
  assert.equal(handovers(o2, floor, id).length, 1);
});

test('off GitHub a task’s text never names an issue; on GitHub every reference does, as before (#123 included)', async () => {
  // The words alone.
  assert.equal(assignmentFrom('Work on issue #12: the order export, as the card says', 'K', 5, false, true)?.issue, undefined);
  assert.equal(assignmentFrom('could you check these items: It exists: link #123 Abandon', 'K', 5, false, true)?.issue, undefined);
  assert.equal(assignmentFrom('Fix #123: login fails on Safari, see the report', 'K', 5)?.issue, 123, 'on GitHub #123 is an issue like any other');
  assert.equal(assignmentFrom('Work on issue #123 (the order export) as planned', 'K', 5)?.issue, 123);
  assert.equal(assignmentFrom('Fix the login redirect, see #42 for the steps', 'K', 5)?.issue, 42);
  assert.equal(assignmentFrom('Pick up the export work from issue 12 today', 'K', 5)?.issue, 12);
  assert.equal(assignmentFrom('Fix #123 first, then look at the PR #45 comments', 'K', 5)?.issue, 123, 'the first reference, as before');
  // Through the task book: off GitHub no issue on the member's task or its record; on GitHub as before.
  const off = proposed(true);
  const said = 'Check these cards: ⚠ Unconfirmed issue #123 may or may not exist, link #77';
  const prep = await off.o.roster.tasks.prepare(off.floor, LEAD, said, 'console');
  assert.ok(off.o.roster.tasks.assign(off.floor, LEAD, prep.text, 'Keith', 'console', prep.task?.executionId));
  assert.equal(lead(off.o, off.floor).task?.issue, undefined);
  assert.equal(off.o.roster.tasks.ids.of(off.floor.id).get(off.floor.id, lead(off.o, off.floor).task!.taskId!)?.issue, undefined);
  const on = proposed(false);
  assert.ok(on.o.roster.tasks.assign(on.floor, LEAD, 'Work on GitHub issue #9 (Discovery): kick off with the client', 'Keith'));
  assert.equal(lead(on.o, on.floor).task?.issue, 9);
  assert.ok(on.o.roster.tasks.assign(on.floor, LEAD, 'Fix #123: login fails on Safari, see the report', 'Keith'));
  assert.equal(lead(on.o, on.floor).task?.issue, 123);
});

test('off GitHub: a hand-over to a Lead with an open task never supersedes it: it carries on with it once the hand-over is done', async () => {
  const { floor, o, id } = proposed(true, 'design', true);
  hire(o, floor, 'working');
  const prep = await o.roster.tasks.prepare(floor, LEAD, 'Build the order list page with paging and filters', 'queue');
  assert.ok(o.roster.tasks.assign(floor, LEAD, prep.text, 'Keith', 'queue', prep.task?.executionId));
  const was = lead(o, floor).task!.taskId!;
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  assert.equal(handovers(o, floor, id)[0].state, 'held');
  assert.equal(lead(o, floor).task?.taskId, was, 'held: still on what it was doing');
  floor.set(LEAD, 'idle');
  await until(() => toLead(floor).length === 1, 'the held hand-over typed');
  assert.equal(lead(o, floor).task?.taskId, prop(o, floor).taskId);
  assert.equal(lead(o, floor).ongoing?.taskId, was, 'what it was on is kept to come back to');
  const events = o.roster.tasks.ids.of(floor.id).get(floor.id, was)!.events.map((e) => e.type);
  assert.ok(!events.includes('superseded'), `never superseded (${events.join(', ')})`);
  // The hand-over done: back to the open task.
  const w = floor.worker(LEAD)!;
  (floor as FakeFloor & { lastWords: () => string }).lastWords = () => 'The new layout is in. task done';
  assert.ok(o.roster.tasks.finished(floor, w));
  assert.equal(o.roster.tasks.resumeOngoing(floor, w), 'Build the order list page with paging and filters');
  assert.equal(lead(o, floor).task?.taskId, was);
});

test('off GitHub: a refused hand-over is tried again after a back-off, said once, never every minute', async () => {
  const { floor, o, id } = proposed(true, 'task', true);
  hire(o, floor, 'exited');
  const lines: string[] = [];
  floor.activity = (t: string) => void lines.push(t);
  floor.wake = () => 'its worktree is gone';
  // Never benched for idling while the clock runs on here.
  o.roster.data(floor.id).settings.idleMinutes = 24 * 60;
  await o.roster.standups.decide(floor, id, 'approve', 'Keith');
  const refusals = () => events.filter((e) => e.action === 'proposal.handover-refused' && e.target?.id === id);
  assert.equal(handovers(o, floor, id).length, 1);
  assert.equal(handovers(o, floor, id)[0].state, 'refused');
  assert.equal(prop(o, floor).handover?.refused?.tries, 1);
  // The minute's look, four times inside the 5-minute back-off.
  for (let i = 0; i < 4; i++) {
    clock.now += 60_000;
    o.roster.tick();
    await settle();
  }
  assert.equal(handovers(o, floor, id).length, 1, 'not every minute');
  assert.equal(o.roster.dispatch.answers.rev(floor.id, handoverRef(id)), 1);
  assert.equal(lines.filter((l) => l.includes("Couldn't hand the approved proposal")).length, 1, 'said once');
  assert.equal(refusals().length, 1);
  // After the back-off: one more try; the third refusal warns (a toast).
  clock.now += retryIn(1) - 4 * 60_000;
  o.roster.tick();
  await until(() => handovers(o, floor, id).length === 2, 'tried again after its back-off');
  // Its refusal noted (the record is written before delivery is asked).
  await until(() => prop(o, floor).handover?.refused?.tries === 2, 'the second refusal');
  clock.now += retryIn(2);
  o.roster.tick();
  await until(() => prop(o, floor).handover?.refused?.tries === HANDOVER_WARN_AFTER, 'the third refusal');
  assert.equal(floor.toasts.filter((t) => t.includes("Couldn't hand the approved proposal")).length, 1);
  // The Lead woken by someone else: tried at once, typed, and its task.
  delete (floor as Partial<FakeFloor>).wake;
  floor.set(LEAD, 'idle');
  o.roster.tick();
  await until(() => toLead(floor).length === 1, 'typed once the Lead is awake');
  await until(() => lead(o, floor).task?.taskId === prop(o, floor).taskId, 'its task');
  assert.equal(prop(o, floor).handover?.refused, undefined);
});

test('off GitHub: the team’s own (auto) proposals are handed over at compile too, one at a time per Lead', async () => {
  const floor = new FakeFloor();
  project(floor, true);
  const o = office(floor);
  hire(o, floor);
  const d = o.roster.data(floor.id);
  const mk = (n: number): Proposal => ({ id: `pa-${n}-${Math.random().toString(36).slice(2, 6)}`, standup: '2026-10-15', role: 'lead-developer', team: 'dev' as Proposal['team'], by: 'Ada', kind: n === 3 ? 'human-action' : 'scope', title: `Auto work ${n}`, detail: '', status: 'auto' });
  const ps = [mk(1), mk(2), mk(3)];
  d.proposals.push(...ps);
  const s = { id: '2026-10-15', date: '2026-10-15', startedAt: clock.now, by: 'schedule', status: 'collecting', waiting: [], reports: [], proposalIds: ps.map((p) => p.id) } as unknown as Standup;
  d.standups.push(s);
  await o.roster.standups.compile(floor, s);
  const typed = () => floor.prompts.filter((x) => x.id === LEAD && x.text.startsWith('Approved proposal: Auto work'));
  assert.equal(typed().length, 1, 'the first only');
  assert.match(typed()[0].text, /^Approved proposal: Auto work 1\n/);
  assert.match(typed()[0].text, /which your team may decide itself/);
  assert.match(String(ps[0].taskId), /^tsk_/);
  assert.deepEqual(ps[0].issue, { offGitHub: true });
  assert.equal(ps[1].handover?.dispatchId, undefined, 'the second waits for the first');
  assert.equal(ps[2].handover, undefined, 'a hands-on action is never handed over');
  o.roster.tick();
  await settle();
  assert.equal(typed().length, 1, 'still waiting while the first is open');
  (floor as FakeFloor & { lastWords: () => string }).lastWords = () => 'Done with it. task done';
  assert.ok(o.roster.tasks.finished(floor, floor.worker(LEAD)!));
  o.roster.tick();
  await until(() => typed().length === 2, 'the second once the first is finished');
  assert.match(typed()[1].text, /^Approved proposal: Auto work 2\n/);
});

test('a card left from before, off GitHub: Abandon tells the Lead and hands nothing over; Record as task hands it over, even when told already', async () => {
  /** Approved and saved, the office stopped before its dispatch settled, and the restart's reconcile not run: a card. */
  const stuck = async (told: boolean) => {
    const { floor, o, id } = proposed(true);
    failWritesFrom(o, 3);
    await o.roster.standups.decide(floor, id, 'approve', 'Keith');
    const o2 = crashAndRestart(floor, o);
    hire(o2, floor);
    await o2.roster.dispatch.ready(floor.id);
    const r = records(o2, floor).find((x) => x.decision === `proposal:${id}`)!;
    await o2.roster.dispatch.settle(floor.id, r, 'outcome-unknown', { note: 'gh failed (timed out): the issue may or may not exist' });
    const p = prop(o2, floor);
    delete p.handover;
    if (told) p.announcedRev = r.answerRev;
    return { floor, o: o2, id, rec: records(o2, floor).find((x) => x.id === r.id)! };
  };
  const a = await stuck(false);
  const before = toLead(a.floor).length;
  assert.deepEqual(await personAct(a.o.roster, a.floor, a.rec.id, 'abandon', 'Keith'), {});
  await settle();
  assert.equal(toLead(a.floor).length, before, 'nothing handed over');
  assert.equal(prop(a.o, a.floor).handover, undefined);
  assert.match(a.o.roster.relays.owed(a.floor.id, 'lead-developer')[0] ?? '', /APPROVED \(this project isn't on GitHub: no issue/, 'only told');
  const r = await stuck(true);
  const was = toLead(r.floor).length;
  assert.deepEqual(await personAct(r.o.roster, r.floor, r.rec.id, 'create-issue', 'Keith'), {});
  await until(() => toLead(r.floor).length === was + 1, 'handed over, though the approval was told before');
  assert.equal(r.o.roster.relays.owed(r.floor.id, 'lead-developer').length, 0);
});
