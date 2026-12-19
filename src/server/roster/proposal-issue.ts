// Approving a proposal makes its GitHub issue as a durable dispatch (Slice 1B-1, plan §2.4): the approval
// is appended to the answer store, the dispatch intent (channel github-issue, the marker
// `office-proposal: <id> rev <n>` that goes into the issue body) is written, and, still before makeIssue,
// the proposal is set to `approved` with no issue and that is flushed to disk: a status release 47 never
// offers for approval again, so neither it nor a restart can make a second issue. Success records the
// issue → submitted. A failure or a timeout from gh may have made the issue anyway, so it is
// outcome-unknown, never retried by itself: reconcile searches for the marker (only a match is conclusive),
// and the person sees Check GitHub / Create it / It exists: link #… (dispatch/person.ts).
// A project that isn't on GitHub (local only, or Team Server alone: local-only.ts) never asks gh: the task is
// made and saved as above, then the dispatch settles at once with no issue (the office's own refusal is
// conclusive: no issue exists and none ever will), so the approval completes and everyone is told.
// Whenever the approval itself is durable (even with the issue unclear), the Lead, the Coordinator and the
// audit hear it once (StandupRunner.announce), from decide or, for a record settled later, the applier here.
// A restart off GitHub settles what an earlier run left (offGitHubSettlement, asked by dispatch/reconcile.ts): a
// record still in flight (gh is never run there) or outcome-unknown from the office's own refusal of gh.

import type { Proposal } from '../../shared/roster/types.js';
import type { DispatchRecord } from '../../shared/dispatch.js';
import type { IssueDraft } from '../../shared/roster/journal.js';
import type { Outcome, Target } from '../dispatch/service.js';
import type { AnswerLine } from '../answers/store.js';
import type { MadeIssue } from './issues.js';
import type { Roster } from './index.js';
import type { TeamFloor } from './types.js';
import { taskLine } from '../../shared/tasks.js';
import { LOCAL_ONLY_TEXT, offGitHubAt } from '../local-only.js';

/** How a github-issue dispatch on a project that isn't on GitHub settles (no issue, ever): the start of its note. */
export const OFF_GITHUB_NOTE = 'not on GitHub: no issue';
const offGitHub = (taskId: string | undefined): Outcome => ({ state: 'submitted', note: `${OFF_GITHUB_NOTE}${taskId ? `; the work is task ${taskId}` : ''}` });
/** Whether a settled github-issue record settled with no issue because the project isn't on GitHub. */
export const settledOffGitHub = (r: Pick<DispatchRecord, 'history' | 'issue'>) => !r.issue && !!r.history[r.history.length - 1]?.note?.startsWith(OFF_GITHUB_NOTE);

/**
 * Reconcile's answer for a github-issue record on a project that isn't on GitHub: in flight (gh was never run, so
 * no issue was made) or outcome-unknown because the office refused gh (its last note says so) → submitted with no
 * issue, naming the proposal's task. Undefined on GitHub, and for any other record: those stay as they are.
 */
export function offGitHubSettlement(roster: Roster, floor: TeamFloor, r: DispatchRecord): Outcome | undefined {
  if (r.channel !== 'github-issue' || !offGitHubAt(floor.dir)) return undefined;
  const refused = r.state === 'outcome-unknown' && !!r.history[r.history.length - 1]?.note?.includes(LOCAL_ONLY_TEXT);
  if (r.state !== 'in-flight' && !refused) return undefined;
  const p = r.proposalId ? roster.data(floor.id).proposals.find((x) => x.id === r.proposalId) : undefined;
  return offGitHub(p?.taskId);
}

/** The issue body with the proposal's marker as its last line. */
export const withIssueMarker = (draft: IssueDraft, marker: string): IssueDraft => ({ ...draft, body: `${draft.body}\n\n---\n${marker}` });

/** The github-issue target: the conservative status on disk first, then the issue. */
export function issueTarget(roster: Roster, floor: TeamFloor, p: Proposal, by: string, make: (marker: string) => Promise<MadeIssue>, supersedes?: string): Target {
  return {
    channel: 'github-issue',
    workerName: 'GitHub',
    proposalId: p.id,
    ...(supersedes ? { supersedes } : {}),
    payload: (marker) => `${p.title}\n\n${marker}`,
    act: async (r): Promise<Outcome> => {
      const was = { status: p.status, issue: p.issue };
      p.status = 'approved';
      delete p.issue;
      p.dispatchId = r.id;
      // Its work is a task from now on (Slice 1B-4): the task id rides in the issue body, under the marker. The
      // task's record and the proposal pointing at it are both on disk before the issue is made.
      const store = roster.tasks.ids.of(floor.id);
      const hadTask = p.taskId;
      try {
        p.taskId ??= (await store.createDurable(floor.id, { source: 'proposal', text: p.title })).id;
        await store.durable(floor.id, p.taskId);
      } catch (err) {
        Object.assign(p, was);
        if (hadTask) p.taskId = hadTask;
        else delete p.taskId;
        return { state: 'failed', note: `the task's record couldn't be saved before making the issue (${(err as Error).message}), so no issue was made` };
      }
      try {
        await roster.file(floor.id).flushCritical();
      } catch (err) {
        Object.assign(p, was);
        return { state: 'failed', note: `the approval couldn't be saved before making the issue (${(err as Error).message}), so no issue was made` };
      }
      // Not on GitHub: gh would be refused before it runs, so there's nothing to ask and nothing unclear.
      if (offGitHubAt(floor.dir)) return offGitHub(p.taskId);
      let made: MadeIssue;
      try {
        // The marker stays the body's last line (reconcile and people look for it there), the task line just above it.
        made = await make(`${taskLine(p.taskId)}\n${r.marker}`);
      } catch (err) {
        if ((err as Error).message === LOCAL_ONLY_TEXT) return offGitHub(p.taskId);
        return { state: 'outcome-unknown', note: `gh failed (${(err as Error).message.slice(0, 160)}): the issue may or may not exist` };
      }
      // The project went off GitHub between the look and the call: the office refused it, so no issue was made.
      if (made.error === LOCAL_ONLY_TEXT) return offGitHub(p.taskId);
      if (made.error) return { state: 'outcome-unknown', note: `gh said: ${made.error.slice(0, 160)} (the issue may or may not exist)` };
      if (made.dryRun) return { state: 'submitted', note: 'dry run: no issue made' };
      if (made.number) store.setIssue(floor.id, p.taskId, made.number);
      return { state: 'submitted', issue: { ...(made.number ? { number: made.number } : {}), ...(made.url ? { url: made.url } : {}) }, note: made.number ? `issue #${made.number}` : 'made' };
    },
  };
}

/**
 * The Project Manager's approval with its issue. `error`: it isn't approved (nothing to announce). `warning`: it
 * is approved and that is on disk, but the issue's outcome is unknown (the person settles it on the card; the
 * proposal stays approved, no issue). Neither: approved, its issue settled (made, dry run, or not on GitHub).
 */
export async function approveWithIssue(roster: Roster, floor: TeamFloor, p: Proposal, by: string, why: string | undefined, make: (marker: string) => Promise<MadeIssue>, expectedRev?: number): Promise<{ error?: string; warning?: string }> {
  let dry = false;
  const r = await roster.dispatch.answer(floor.id, {
    decision: `proposal:${p.id}`,
    expectedRev,
    current: () => ({ rev: p.answerRev ?? 0, state: p.status, ...(p.status !== 'pending' && p.status !== 'change' ? { open: `Already ${p.status === 'auto' ? 'decided by the team' : p.status}` } : {}) }),
    revision: { kind: 'approve', text: why ?? '', by },
    targets: () => [issueTarget(roster, floor, p, by, make)],
    apply: (rev, records) => {
      const rec = records[0];
      p.answerRev = rev;
      // A failed one restored the proposal's status (act): it isn't approved, so nothing is applied.
      if (rec?.state === 'failed') return;
      if (rec) applyIssue(p, rec);
      dry = rec?.history[rec.history.length - 1]?.note === 'dry run: no issue made';
      if (dry) p.issue = { dryRun: true };
    },
  });
  if (!r.ok) return { error: r.error };
  const rec = r.results[0]?.records[0];
  if (!rec) return { error: 'Not approved' };
  if (rec.state === 'failed') return { error: `Couldn't make the issue: ${rec.history[rec.history.length - 1]?.note ?? 'failed'}` };
  if (r.results[0].pending) {
    p.answerRev = r.results[0].rev;
    roster.touch(floor);
    // Approved on disk only once the task and the approval were saved (act restores the status otherwise).
    if (p.status !== 'approved') return { error: `Not approved: ${rec.history[rec.history.length - 1]?.note ?? 'unclear'}` };
    return { warning: `Couldn't confirm the issue was made (${rec.history[rec.history.length - 1]?.note ?? 'unclear'}). It is approved without an issue: check GitHub, then say on the card in Needs you (Create it, or It exists)` };
  }
  return {};
}

/** The issue a settled github-issue dispatch made (or a person linked) on its proposal; none, said so, off GitHub. */
export function applyIssue(p: Proposal, r: DispatchRecord) {
  p.status = 'approved';
  p.dispatchId = r.id;
  if (r.issue?.number || r.issue?.url) p.issue = { ...(r.issue.number ? { number: r.issue.number } : {}), ...(r.issue.url ? { url: r.issue.url } : {}) };
  else if (settledOffGitHub(r)) p.issue = { offGitHub: true };
}

/** The applier for proposal:<id> records settled later (reconcile found the issue, a person linked one or chose Create it). */
export function hookProposals(roster: Roster) {
  roster.dispatch.appliers.set('proposal', async (floorId, r, line) => {
    const p = roster.data(floorId).proposals.find((x) => `proposal:${x.id}` === r.decision);
    if (!p) return;
    applyIssue(p, r);
    if (p.taskId && r.issue?.number) roster.tasks.ids.of(floorId).setIssue(floorId, p.taskId, r.issue.number);
    const floor = roster.deps.floors().find((f) => f.id === floorId);
    if (floor) await announceLater(roster, floor, p, r, line);
    else
      await roster
        .file(floorId)
        .flushCritical()
        .catch(() => undefined);
  });
}

/**
 * An approval whose issue was unclear when it was made, its card now settled or abandoned by a person: told now
 * unless it was then (announce runs once per revision; a proposal no longer approved isn't announced), then saved.
 * `handOver: false` (abandoned): off GitHub the Lead is only told, not handed the work (proposal-handover.ts).
 */
export async function announceLater(roster: Roster, floor: TeamFloor, p: Proposal, r: DispatchRecord, line?: Pick<AnswerLine, 'by' | 'text'>, o: { handOver?: boolean } = {}) {
  const answers = roster.dispatch.answers;
  const latest = answers.latest(floor.id, r.decision);
  const l = line ?? (latest?.rev === r.answerRev ? latest : (await answers.history(floor.id, r.decision).catch(() => [] as AnswerLine[])).find((x) => x.rev === r.answerRev));
  await roster.standups.announce(floor, p, 'approve', l?.by ?? p.decidedBy ?? 'the Project Manager', l?.text?.trim() || undefined, r.answerRev, o);
  roster.touch(floor);
  await roster
    .file(floor.id)
    .flushCritical()
    .catch(() => undefined);
}
