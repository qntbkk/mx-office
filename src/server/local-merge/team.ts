// The team's merge on a project off GitHub (`office-workers merge <branch>`, hooks/office-merge.ts; Dec 2026). A project
// on Mendix Team Server or kept on this machine has no pull requests, so the agents merged reviewed branches with plain
// git, and the review gate flagged every one of those commits as having skipped review. Now the member covering
// Management or the Development Lead (shared/roster/autonomy.ts TEAM_MERGERS) merges through the office, at a level
// whose row says the team merges (`teamMerges`: Autonomous):
//   - the branch's head needs an approving review in the office's book (./index.ts reviewLocal): the Project Manager's
//     from the panel, or a Lead's recorded before; with none, the command carries the caller's own (--review "…"),
//     never by one of the branch's authors, and never over someone's open "changes" review. The caller's own is held to
//     the Playbook's rule for a pull request's review (shared/review-gate.ts): the checks run with their results and the
//     files read (an optional Head: must be the commit merged), and never within REVIEW_MIN_MINUTES of the commit;
//   - a branch that changes only team journals (docs/team/<team>.md) needs no independent review: the merger books a
//     "journal only" review of it (live, Dec 2026: half of a coordinator's merges were its own journal);
//   - the office's mx check at that commit (merge-check/), started when none is recorded: one still running says to
//     run the command again, a failing one refuses (notes-only branches have nothing to check);
//   - then exactly the Project Manager's merge (./merge.ts): --no-ff as the office, pushed to origin without force,
//     booked with the agent's name, so the review gate counts the commit as reviewed; main goes on to Team Server as
//     after any merge.
// At a level where merging is the Project Manager's, nothing merges: the review is recorded and a merge request card is
// filed for them instead (an escalation naming the commit, which the office closes once the commit is on main).

import type { Floor } from '../floor.js';
import type { Ctx } from '../office/context.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { gitGraphsOf, runGit } from '../gitgraph/index.js';
import { offGitHubAt } from '../local-only.js';
import { AUTONOMY, TEAM_MERGERS, type AutonomyLevel } from '../../shared/roster/autonomy.js';
import type { Coverage } from '../../shared/roster/coverage.js';
import type { RoleId } from '../../shared/roster/roles.js';
import type { EscalationAsk } from '../../shared/roster/escalation.js';
import type { LocalMergeReview } from '../../shared/local-merge.js';
import { mergeCheckWords } from '../../shared/merge-check.js';
import { parseReview, reviewComplete, REVIEW_MIN_MINUTES } from '../../shared/review-gate.js';
import { agent, audit } from '../audit/index.js';
import { ensureCheck, officeDeps } from '../merge-check/index.js';
import { BRANCH_OK, bookOf, commitOn, levelOf, ref, reviewAt, reviewLocal, saveBook, type LocalMergeDeps } from './index.js';
import { mergeLocal } from './merge.js';
import { kindAt } from './describe.js';
import { forgetView } from './view-cache.js';

/** What the command asks: the branch whose head to merge, and the caller's review of it when none is recorded. */
export interface TeamMergeAsk {
  branch: string;
  review?: string;
  /** The commit the review names (its Head: line): it must be the one merged. */
  head?: string;
}

/** How the command's review is written: the Playbook's Checks and Files read, on one line or several. */
export const REVIEW_SHAPE = '--review "Checks: npm test → 12 passed; mx check → 0 errors. Files read: app.js; docs/team/development.md"';

/** A team journal (docs/team/<team>.md): the only change merged without an independent review. */
const JOURNAL = /^docs\/team\/[^/]+\.md$/;
export const journalOnly = (paths: readonly string[]) => paths.length > 0 && paths.every((p) => JOURNAL.test(p.trim()));

/**
 * The caller's review, held to the Playbook's rule for a pull request's (shared/review-gate.ts parseReview): a check with
 * its result and a file read at least, on one line ("Checks: a → b; c → d. Files read: x; y") or as its lists. The
 * reviewer is the caller, so a `Review:` first line is optional. Its Head (if given) and whether it approves, or what
 * is missing.
 */
export function teamReviewOf(text: string): { head?: string } | string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    // Headers run into one line (capitalised, after a full stop or a semicolon) go on lines of their own: "mx check: 0 errors" stays a check.
    .replace(/(?:^|\n|[.;]\s+)(Checks?(?: run)?|Files?(?: read)?|Head|Verdict)\s*:\s*/g, (_m, h: string) => `\n${h}: `)
    .trim();
  const r = parseReview(/^\s*\**Review\**:/i.test(lines) ? lines : `Review: you\n${lines}`);
  if (!reviewComplete(r)) {
    const missing = [!r?.checks.length ? 'the checks you ran, each with its result ("npm test → 12 passed")' : '', !r?.files.length ? 'the files you read' : ''].filter(Boolean).join(' and ');
    return `A review names ${missing}, as a pull request's Review comment does: ${REVIEW_SHAPE}`;
  }
  const verdict = /^\s*Verdict:\s*(.+)$/im.exec(lines)?.[1].trim();
  if (verdict && !/^approve/i.test(verdict)) return `That review doesn't approve (Verdict: ${verdict}): nothing merges on it. Ask for the changes instead.`;
  const head = /^\s*Head:\s*@?([0-9a-f]{7,40})\b/im.exec(lines)?.[1].toLowerCase();
  return head ? { head } : {};
}

/** The caller's seat on the team: its role, who covers each team, and the members' names. */
export interface TeamSeat {
  role?: RoleId;
  coverage: Coverage;
  nameOf(role: RoleId): string;
}

/** Seams for the tests: the merge's own, the level, the caller's seat and the merge request the Project Manager gets. */
export interface TeamMergeDeps extends Partial<LocalMergeDeps> {
  level?: AutonomyLevel;
  seat?: TeamSeat;
  /** Files the merge request for the Project Manager as the caller's escalation: its id, and whether it joined an open one. */
  raise?: (ask: EscalationAsk) => { id: string; joined: boolean };
}

export interface TeamMergeOut {
  status: number;
  body: Record<string, unknown>;
}

const short = (s: string) => s.slice(0, 7);
const no = (status: number, error: string): TeamMergeOut => ({ status, body: { error } });

/** The request's fields, or what is wrong with it. */
export function readTeamMerge(body: unknown): TeamMergeAsk | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const branch = typeof b.branch === 'string' ? b.branch.trim() : '';
  if (!branch) return 'Say which branch: office-workers merge <branch>';
  if (!BRANCH_OK.test(branch)) return 'Not a branch name';
  const raw = typeof b.review === 'string' ? b.review.trim().slice(0, 2000) : '';
  if (!raw) return { branch };
  const shaped = teamReviewOf(raw);
  if (typeof shaped === 'string') return shaped;
  return { branch, review: raw.replace(/\s+/g, ' '), ...(shaped.head ? { head: shaped.head } : {}) };
}

/** Who may merge on this team: the members covering Management and Development, by name. */
const mergersOf = (seat: TeamSeat): RoleId[] => [...new Set(TEAM_MERGERS.map((t) => seat.coverage[t]))];

/** The merge request the Project Manager gets when the level keeps merges theirs: it names the commit (shared/merge-target.ts). */
function requestOf(branch: string, sha: string, main: string, review: LocalMergeReview, level: AutonomyLevel): EscalationAsk {
  return {
    urgency: 'important',
    // Merging is theirs at this level: a hands-on action, never filed quietly as FYI.
    trigger: 'needs-human',
    title: `Merge ${branch} @${short(sha)} into ${main}: reviewed by ${review.by}`,
    details: [
      `${branch} is reviewed at @${short(sha)} by ${review.by}${review.note ? `: ${review.note}` : ''}.`,
      `At autonomy level ${level} (${AUTONOMY[level].name}) merges are the Project Manager's: merge it in the Developer view (local merge, Approve is recorded already), or say what has to change first.`,
    ].join('\n'),
    options: [],
  };
}

/** `office-workers merge <branch>`: merged, a merge request filed, or why not (status and body for the hook). */
export async function teamMerge(ctx: Ctx, floor: Floor, me: Pick<WorkerInfo, 'id' | 'name' | 'kind'>, ask: TeamMergeAsk, deps: TeamMergeDeps = {}): Promise<TeamMergeOut> {
  const git = deps.git ?? runGit;
  if (me.kind !== 'agent') return no(400, 'Only an agent merges this way');
  const off = offGitHubAt(floor.dir);
  if (!off) return no(409, 'This project is on GitHub: open a pull request, and it merges through the merge gate. office-workers merge is for projects off GitHub (Team Server, or kept on this machine).');
  const seat = deps.seat;
  if (!seat) return no(409, 'This project has no team: the Project Manager merges in the Developer view');
  const mergers = mergersOf(seat);
  if (!seat.role || !mergers.includes(seat.role)) {
    const names = mergers.map((r) => seat.nameOf(r)).join(' or ');
    return no(403, `Only ${names} (covering ${TEAM_MERGERS.join(' or ')}) merge into main: tell ${seat.nameOf(seat.coverage.management)} that ${ask.branch} is ready (office-workers tell), with your review`);
  }
  const main = (await gitGraphsOf(ctx).graph(floor)).defaultBranch;
  if (ask.branch === main) return no(400, `${main} can't be merged into itself`);
  const head = await ref(git, floor.dir, `refs/heads/${ask.branch}`);
  if (!head) return no(404, `There's no branch ${ask.branch} in the project`);
  const c = await commitOn(git, floor.dir, main, ask.branch, head);
  if ('error' in c) return no(c.status, `Not merged: ${c.error}`);
  const now = deps.now ?? Date.now;
  // The head's review: one recorded already (the Project Manager's, or a Lead's), else the caller's own from --review.
  const book = bookOf(ctx.cfg.dataDir, floor.id);
  const had = reviewAt(book.reviews, ask.branch, c.full);
  if (had?.verdict === 'changes' && had.by !== me.name) return no(409, `Not merged: ${had.by} asked for changes at @${short(c.full)}${had.note ? ` (${had.note})` : ''}. Make them on the branch; the new head needs its own review.`);
  let review = had?.verdict === 'approve' ? had : undefined;
  const what = await kindAt(git, floor.dir, c.target, c.full);
  if (!review && journalOnly(what.paths)) {
    // Only team journals: nothing in the app or the agents' rules changes, so the merger's own word is enough.
    review = { branch: ask.branch, sha: c.full, verdict: 'approve', by: me.name, byId: me.id, at: now(), note: `Journal only (${what.paths.slice(0, 6).join(', ')}): merged without an independent review` };
    book.reviews.push(review);
    saveBook(ctx.cfg.dataDir, floor.id, book);
    forgetView(floor.id);
    audit.record({ floor: floor.id, actor: agent(me.name, me.id), action: 'local-merge.review', target: { kind: 'branch', id: ask.branch, label: ask.branch }, summary: `${me.name} booked ${ask.branch} at ${short(c.full)} as journal only: no independent review needed`, details: { sha: c.full, verdict: 'approve', journal: what.paths } });
  }
  if (!review && ask.review) {
    if (ask.head && !c.full.startsWith(ask.head)) return no(409, `Not merged: your review names @${ask.head.slice(0, 7)}, but the head of ${ask.branch} is @${short(c.full)}. Review the head (git rev-parse ${ask.branch}) and give that review.`);
    // As on GitHub, never within REVIEW_MIN_MINUTES of the work: here from the head's commit time.
    const at = Number((await git(['log', '-1', '--format=%ct', c.full], floor.dir).catch(() => '')).trim()) * 1000;
    const ready = at + REVIEW_MIN_MINUTES * 60_000;
    if (at && now() < ready) return no(409, `Not merged: @${short(c.full)} was committed ${Math.max(0, Math.round((now() - at) / 60_000))} minutes ago, and a review counts from ${REVIEW_MIN_MINUTES} minutes after the commit. Run the same command again after ${new Date(ready).toISOString().slice(11, 16)} UTC.`);
    const r = await reviewLocal(ctx, floor, { branch: ask.branch, sha: c.full, verdict: 'approve', note: ask.review }, { name: me.name, id: me.id, agent: true }, deps);
    if (!r.ok) return no(r.status, `Not merged: ${r.error}`);
    review = r.review;
  }
  if (!review) return no(409, `Not merged: @${short(c.full)}, the head of ${ask.branch}, has no review. Review it and give your review with the command: office-workers merge ${ask.branch} ${REVIEW_SHAPE}. You can't review commits you wrote: then another Lead covering Management or Development merges it (a branch of team journals only needs no other review).`);
  const level = deps.level ?? levelOf(ctx, floor);
  if (!AUTONOMY[level].teamMerges) {
    const raise = deps.raise;
    if (!raise) return no(409, `At autonomy level ${level} (${AUTONOMY[level].name}) merges are the Project Manager's, and the office couldn't file the request: escalate it (office-workers escalate)`);
    const e = raise(requestOf(ask.branch, c.full, main, review, level));
    return {
      status: 200,
      body: {
        ok: true,
        requested: true,
        sha: c.full,
        review: { by: review.by, at: review.at },
        escalation: { id: e.id, ...(e.joined ? { joined: true } : {}) },
        note: `Not merged: at autonomy level ${level} (${AUTONOMY[level].name}) merges are the Project Manager's. ${e.joined ? `Your request joined the open one (${e.id})` : `Filed a merge request for them (${e.id})`}, with ${review.by}'s review of @${short(c.full)}; the office closes it once the commit is on ${main}. Don't merge with git; carry on meanwhile.`,
      },
    };
  }
  // The office's mx check at exactly this commit (merge-check/): notes-only branches change nothing in the app.
  if (what.kind !== 'notes') {
    const check = await ensureCheck(deps.check ?? (await officeDeps(ctx)), floor, c.full, `${me.name} (team merge)`).catch(() => undefined);
    const words = check ? mergeCheckWords(check) : `No mx check at @${short(c.full)}`;
    if (check?.status === 'running') return no(409, `Not merged yet: ${words}. Run the same command again in a few minutes; ${review.by}'s review is kept, so no --review is needed.`);
    if (!check || (check.status !== 'pass' && check.status !== 'no-app')) return no(409, `Not merged: ${words}. Fix the model on ${ask.branch} (the new head needs its own review), or escalate (office-workers escalate) when only the Project Manager can clear it.`);
  }
  const done = await mergeLocal(ctx, floor, { branch: ask.branch, sha: c.full }, { name: me.name, id: me.id, agent: true }, deps);
  if (!done.ok) return no(done.status, done.error);
  const onward = off === 'teamserver' ? ` The office pushes ${main} on to Team Server.` : '';
  return { status: 200, body: { ok: true, merged: true, branch: ask.branch, sha: done.sha, merge: done.merge, into: done.into, newer: done.newer, reviewedBy: review.by, told: done.told, note: `${done.words} ${main} is now @${short(done.merge)}; the review gate counts it as reviewed.${onward}` } };
}
