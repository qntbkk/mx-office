// Approved work handed to its Lead on a project that isn't on GitHub (local only, or Team Server alone). On GitHub the
// issue is the hand-over: labelled team:<team>, it is on the Lead's board, and its task finishes when it closes. Off
// GitHub there is no issue (proposal-issue.ts settles the approval with none), so without this the Lead got a one-line
// note naming a task id it couldn't look up, and nobody did the work. Now, when the approval is announced
// (StandupRunner.announce), or when the standup compiles one the team may decide itself (`auto`), any proposal but a
// hands-on action (that gets its hands-on card instead) is handed to the Lead that proposed it as its task:
//   - the message is the proposal's title and detail, who approved it, "do it now; say `task done` when it's
//     finished", and the task's line (the approval's task, so its id stays the same);
//   - it goes as a durable dispatch (decision `proposal-task:<id>`, covering `proposal:<id>` at the approval's
//     revision): its intent on disk before typing, held for the turn under way, an asleep Lead woken with it;
//   - once it is typed it becomes the Lead's task in the task book (tasks.assign, source `proposal`), as a note on top
//     of what the Lead was on: that task carries on afterwards (resumeOngoing), never superseded by the hand-over. It
//     ends through the normal outcomes (`task done`, claims, a merge naming its task id), not an issue's close;
//   - one at a time per Lead: the next waits until the last is finished (or put aside), so approvals never pile up.
// Once per approval revision: the proposal keeps the intent (`handover`, in the roster file), and a dispatch already
// written for that revision (a crash before the roster saved) is taken as the hand-over, never typed again. A Lead
// that isn't at work (benched, never hired), or a project paused or over its spend cap, waits: the minute's look
// (Roster.tick) hands it over once the Lead is back, as held tells wait for their agent. A hand-over delivery refuses
// (an asleep Lead that can't be woken, a prompt error) is tried again only after a back-off (5 minutes, doubling, at
// most 6 hours), or at once when the Lead is re-hired or awake again; the first refusal is a line in the activity and
// the audit log (`proposal.handover-refused`), the third a warning toast too, never a silent loop.

import type { Proposal } from '../../shared/roster/types.js';
import type { DispatchRecord } from '../../shared/dispatch.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { taskLine } from '../../shared/tasks.js';
import { audit, byWhom, office } from '../audit/index.js';
import { offGitHubAt } from '../local-only.js';
import { isAsleepStatus } from './bench.js';
import { typeTarget } from './dispatch-send.js';
import type { Roster } from './index.js';
import type { MemberRecord } from './store.js';
import { dispatchTaskOf } from './task-ids.js';
import type { TeamFloor } from './types.js';

/** The decision a hand-over's dispatch is recorded under. */
export const handoverRef = (proposalId: string) => `proposal-task:${proposalId}`;

/** A refused hand-over is tried again after this, doubling with each refusal up to the most below. */
export const HANDOVER_RETRY_MS = 5 * 60_000;
export const HANDOVER_RETRY_MAX_MS = 6 * 60 * 60_000;
/** The refusal that also warns (a toast), after the first one's activity line. */
export const HANDOVER_WARN_AFTER = 3;

/** How long after `tries` refusals the next attempt waits. */
export const retryIn = (tries: number) => Math.min(HANDOVER_RETRY_MS * 2 ** Math.max(0, tries - 1), HANDOVER_RETRY_MAX_MS);

/** Hand-overs under way (floor:proposal): one at a time, so the announce and the minute's look never send two. */
const sending = new Set<string>();

/**
 * Whether an approved proposal's work goes to its Lead as a task: off GitHub, approved by the Project Manager or one
 * the team may decide itself, anything but a hands-on action (a person's: raiseHandsOn).
 */
export const handsOver = (floor: TeamFloor, p: Proposal) => (p.status === 'approved' || p.status === 'auto') && p.kind !== 'human-action' && !!offGitHubAt(floor.dir);

/** The hand-over's words: the proposal, who approved it, what to do, and its task's line last. */
export function handoverText(p: Proposal, by: string, taskId: string): string {
  const detail = p.detail.replace(/\r\n?/g, '\n').trim();
  const approved = p.status === 'auto' ? 'which your team may decide itself at this autonomy level' : `approved by ${by}`;
  return [
    `Approved proposal: ${p.title}`,
    ...(detail ? ['', detail] : []),
    '',
    `Your proposal from standup ${p.standup}, ${approved}: do it now; say \`task done\` and what you delivered in one line when it's finished. This project isn't on GitHub, so there is no issue: this message is the hand-over.`,
    '',
    taskLine(taskId),
  ].join('\n');
}

/**
 * Called when an approval is announced (or an `auto` one compiled): on a project off GitHub, records the intent to hand
 * the proposal's work to its Lead (once per approval revision) and hands it over now when the Lead is free for it.
 * Never throws.
 */
export async function handOverApproved(roster: Roster, floor: TeamFloor, p: Proposal, by: string, rev = p.answerRev ?? 0) {
  if (!handsOver(floor, p) || p.handover?.rev === rev) return;
  p.handover = { rev, by, at: roster.deps.now() };
  roster.touch(floor, true);
  await handOver(roster, floor, p);
}

/** The minute's look: a hand-over typed while its callback was lost (a restart) becomes the Lead's task; waiting ones go out. */
export function handOverWaiting(roster: Roster, floor: TeamFloor) {
  for (const p of roster.data(floor.id).proposals) {
    if (!p.handover) continue;
    if (p.handover.dispatchId) taken(roster, floor, p, roster.dispatch.store.get(floor.id, p.handover.dispatchId));
    else void handOver(roster, floor, p);
  }
}

/** Whether `taskId` is (or was lately) one of the member's tasks. */
const knows = (m: MemberRecord, taskId: string | undefined) => !!taskId && [m.task, m.ongoing, ...(m.prevTasks ?? [])].some((x) => x?.taskId === taskId);

/** Typed, or a person said it went in: the hand-over reached the Lead. */
const typedState = (r: DispatchRecord) => r.state === 'submitted' || r.state === 'person-confirmed-sent';

/**
 * A hand-over the Lead hasn't finished: held or in flight to it, typed but not yet its task, or its open task now. The
 * next hand-over to the same Lead waits for it.
 */
function unfinished(roster: Roster, floor: TeamFloor, q: Proposal, m: MemberRecord): boolean {
  const h = q.handover;
  if (!h?.dispatchId) return false;
  if (h.assignedAt !== undefined) {
    const t = m.task;
    return !!q.taskId && t?.taskId === q.taskId && t.doneAt === undefined && !t.pending;
  }
  const r = roster.dispatch.store.get(floor.id, h.dispatchId);
  return !!r && r.workerId === m.workerId && (r.state === 'prepared' || r.state === 'in-flight' || r.state === 'held' || typedState(r));
}

/**
 * The hand-over typed: it becomes the Lead's task, on top of what it was on, once (`assignedAt`). `typed`: the caller
 * saw it typed (delivery's onSent), so the record's state needn't say so yet; otherwise only a typed record counts.
 */
function taken(roster: Roster, floor: TeamFloor, p: Proposal, r: DispatchRecord | undefined, typed = false) {
  const h = p.handover;
  if (!h || h.assignedAt !== undefined || !r?.workerId || !(typed || typedState(r))) return;
  const m = roster.data(floor.id).members[p.role];
  if (!m || m.workerId !== r.workerId) return;
  h.assignedAt = roster.deps.now();
  if (!knows(m, r.task?.taskId)) roster.tasks.assign(floor, r.workerId, r.payload, h.by, 'proposal', r.task?.executionId);
  roster.touch(floor, true);
}

/**
 * A hand-over delivery refused (or that couldn't be written): noted on the proposal, so the next try waits out its
 * back-off, and said (the first time in the activity and the audit, the HANDOVER_WARN_AFTER-th as a toast too).
 */
function refused(roster: Roster, floor: TeamFloor, p: Proposal, name: string, w: WorkerInfo, why: string) {
  const h = p.handover!;
  const tries = (h.refused?.tries ?? 0) + 1;
  h.refused = { at: roster.deps.now(), tries, why: why.slice(0, 160), workerId: w.id, ...(isAsleepStatus(w.status) ? { asleep: true } : {}) };
  roster.touch(floor, true);
  if (tries !== 1 && tries !== HANDOVER_WARN_AFTER) return;
  const mins = Math.round(retryIn(tries) / 60_000);
  const line = `Couldn't hand the approved proposal “${p.title}” to ${name} (${h.refused.why}): the office tries again in ${mins} minutes, or as soon as ${name} is back at work`;
  floor.activity?.(`⚠️ ${line}`);
  if (tries === HANDOVER_WARN_AFTER) floor.toast(`⚠️ ${line}`, 'warn');
  audit.record({ floor: floor.id, actor: office(), action: 'proposal.handover-refused', target: { kind: 'proposal', id: p.id, label: p.title }, summary: line.slice(0, 240), details: { delivery: 'refused', tries, rev: h.rev }, ids: { ...(p.taskId ? { taskId: p.taskId } : {}), roleId: p.role, agentInstanceId: w.id }, severity: 'warning' });
}

/** Hands a waiting hand-over to the Lead when it's free for it: typed, held for its turn, or woken with. Never throws. */
export async function handOver(roster: Roster, floor: TeamFloor, p: Proposal): Promise<'handed' | 'waiting'> {
  const h = p.handover;
  if (!h || h.dispatchId) return 'handed';
  const key = `${floor.id}:${p.id}`;
  if (sending.has(key) || !handsOver(floor, p)) return 'waiting';
  sending.add(key);
  let w: WorkerInfo | undefined;
  let name = 'the Lead';
  try {
    const d = roster.data(floor.id);
    const m = d.members[p.role];
    w = m && roster.workerOf(floor, m);
    // Not at work (benched, never hired), or nothing may start a turn now: it waits for the minute's look.
    if (!m || !w || m.phase !== 'active' || w.kind !== 'agent' || roster.delivery.paused(floor)) return 'waiting';
    const lead = w;
    name = m.name;
    await roster.dispatch.ready(floor.id);
    const ref = handoverRef(p.id);
    const before = roster.dispatch.store.list(floor.id).find((r) => r.decision === ref && r.state !== 'refused' && r.state !== 'failed' && !!r.covers?.some((c) => c.decision === `proposal:${p.id}` && c.answerRev === h.rev));
    if (before) {
      // Written before a restart lost the roster's note of it: that is the hand-over (never typed twice).
      h.dispatchId = before.id;
      taken(roster, floor, p, before);
      roster.touch(floor, true);
      return 'handed';
    }
    // Refused lately: tried again after its back-off, or at once for a new worker (a re-hire) or one awake again.
    const last = h.refused;
    if (last && last.workerId === lead.id && !(last.asleep && !isAsleepStatus(lead.status)) && roster.deps.now() - last.at < retryIn(last.tries)) return 'waiting';
    // One at a time: another hand-over this Lead hasn't finished goes first.
    if (d.proposals.some((q) => q !== p && q.role === p.role && unfinished(roster, floor, q, m))) return 'waiting';
    // The approval's task (proposal-issue.ts made it); one that settled without it, or the team's own, gets it now, on disk before typing.
    if (!p.taskId) {
      const store = roster.tasks.ids.of(floor.id);
      p.taskId = (await store.createDurable(floor.id, { source: 'proposal', text: p.title })).id;
      roster.touch(floor, true);
    }
    const prep = await roster.tasks.prepare(floor, lead.id, handoverText(p, h.by, p.taskId), 'proposal');
    // Its record couldn't be written (audited): nothing is sent, and it's tried again after the back-off.
    if (prep.error !== undefined) return (refused(roster, floor, p, name, lead, prep.error), 'waiting');
    const typed = prep.text;
    const task = dispatchTaskOf(prep.task);
    let target: ReturnType<typeof typeTarget> | undefined;
    // Held, then typed after the Lead's turn: it becomes the Lead's task then, not while it waits. (Typed now, the
    // record isn't noted yet when this runs: it's taken below.)
    const onSent = () => {
      if (h.dispatchId) taken(roster, floor, p, roster.dispatch.store.get(floor.id, h.dispatchId), true);
    };
    const result = await roster.dispatch.answer(floor.id, {
      decision: ref,
      current: () => ({ rev: roster.dispatch.answers.rev(floor.id, ref) }),
      revision: { kind: 'answer', text: typed, by: h.by },
      // The task is the message: no resume line pointing back at what the Lead was on before.
      targets: () => [(target = typeTarget(roster, floor, lead, typed, { origin: 'office', by: h.by, wake: true, hold: true, between: true, resume: false, onSent }, { covers: [{ decision: `proposal:${p.id}`, answerRev: h.rev }], ...(task ? { task } : {}) }))],
    });
    const sent = target?.sent;
    const rec = result.ok ? result.results[0]?.records[0] : undefined;
    if (!result.ok || !rec || !sent || sent.status === 'refused') return (refused(roster, floor, p, name, lead, !result.ok ? result.error : sent?.status === 'refused' ? sent.why : 'not sent'), 'waiting');
    h.dispatchId = rec.id;
    delete h.refused;
    if (sent.status !== 'held') taken(roster, floor, p, rec, true);
    floor.activity?.(`📌 ${m.name} was handed the approved proposal “${p.title}” as its task${sent.status === 'held' ? ' (after its current turn)' : ''}: this project isn't on GitHub, so there is no issue`);
    audit.record({ floor: floor.id, actor: byWhom(h.by), action: 'proposal.handover', target: { kind: 'proposal', id: p.id, label: p.title }, summary: `Handed the approved proposal “${p.title}” to ${m.name} as its task (not on GitHub: no issue)`, details: { delivery: sent.status, rev: h.rev }, ids: { taskId: p.taskId, ...(prep.task?.executionId ? { executionId: prep.task.executionId } : {}), roleId: p.role, agentInstanceId: lead.id }, severity: 'info' });
    roster.touch(floor, true);
    await roster
      .file(floor.id)
      .flushCritical()
      .catch(() => undefined);
    return 'handed';
  } catch (err) {
    console.error(`agent-office: handing over proposal ${p.id} on ${floor.id}: ${(err as Error).message}`);
    if (w && !h.dispatchId) refused(roster, floor, p, name, w, (err as Error).message);
    return 'waiting';
  } finally {
    sending.delete(key);
  }
}
