// The team's merge on a project off GitHub (server/local-merge/team.ts, `office-workers merge <branch>`), and the review
// gate counting it (review-gate/rolling.ts). Real git in a temp folder, no GitHub: only the member covering Management
// or the Development Lead, only off GitHub, only with a review of the head (recorded, or given with --review and never
// by one of its authors); below the level where the team merges a merge request goes to the Project Manager instead;
// the office's mx check gates it; the merge is booked with the agent's name, so the review gate counts it, while a
// plain git merge folds into the one rolling card. Neutral names, synthetic project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bookOf, forgetLocalMerges, localMergeCommits } from '../src/server/local-merge/index.js';
import { readTeamMerge, teamMerge, type TeamMergeDeps } from '../src/server/local-merge/team.js';
import { forgetLocalOnly } from '../src/server/local-only.js';
import { checkPushes, readPushState } from '../src/server/review-gate/pushes.js';
import { acknowledgeRolling, pushCards } from '../src/server/review-gate/rolling.js';
import { AUTONOMY, TEAM_MERGERS, needsApproval } from '../src/shared/roster/autonomy.js';
import { TEAM_OWNER } from '../src/shared/roster/coverage.js';
import { mergeAskOf } from '../src/shared/merge-target.js';
import type { EscalationAsk } from '../src/shared/roster/escalation.js';
import type { MxCheckResult } from '../src/shared/security.js';
import type { RoleId } from '../src/shared/roster/roles.js';
import { MERGE_RULE_NEWS, tellMergeRule } from '../src/server/local-merge/rule-news.js';
import { MERGE_TOOL, parseMerge } from '../bin/office-merge.js';
import { UsageError, buildRequest, parseArgs } from '../bin/office-workers.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const as = (name: string, email = 'a@agents.mx-office.local') => ['-c', `user.name=${name}`, '-c', `user.email=${email}`];
const NAMES: Partial<Record<RoleId, string>> = { pm: 'Ada', 'lead-developer': 'Ben', 'lead-tester': 'Cleo' };
const seat = (role: RoleId) => ({ role, coverage: { ...TEAM_OWNER }, nameOf: (r: RoleId) => NAMES[r] ?? r });
const REVIEW = 'Checks: npm test → 12 passed; mx check → 0 errors. Files read: app.js; docs/team/development.md';
/** A review counts from REVIEW_MIN_MINUTES after the head's commit: the clock the merges run on. */
const afterWait = () => Date.now() + 11 * 60_000;

test('team-merge: the autonomy table says where the team merges, always the opposite of merges needing the PM', () => {
  for (const l of [1, 2, 3, 4] as const) assert.equal(AUTONOMY[l].teamMerges, !needsApproval(l, 'merge'), `level ${l}`);
  assert.equal(AUTONOMY[4].teamMerges, true, 'Autonomous: the team merges');
  assert.equal(AUTONOMY[3].teamMerges, false);
  assert.deepEqual([...TEAM_MERGERS], ['management', 'development']);
});

test('team-merge: the command line, the request and the MCP tool', () => {
  assert.deepEqual(parseArgs(['merge', 'office/ben-1', '--review', REVIEW]), { cmd: 'merge', branch: 'office/ben-1', review: REVIEW, json: false });
  assert.deepEqual(parseMerge(['office/ben-1', '--json'], UsageError), { cmd: 'merge', branch: 'office/ben-1', json: true });
  assert.throws(() => parseArgs(['merge']), UsageError);
  assert.throws(() => parseArgs(['merge', 'a', 'b']), UsageError);
  assert.throws(() => parseArgs(['merge', 'a', '--review']), UsageError);
  const req = buildRequest('merge', { url: 'http://127.0.0.1:1', worker: 'w1', token: 't' }, { branch: 'office/ben-1' });
  assert.match(req.url, /\/office\/workers\/merge\?worker=w1$/);
  assert.ok(req.timeout >= 10 * 60_000, 'a merge checks out the whole app: minutes on Windows');
  assert.equal(MERGE_TOOL.name, 'merge_branch');
  assert.deepEqual(MERGE_TOOL.inputSchema.required, ['branch']);
  assert.deepEqual(readTeamMerge({ branch: 'office/ben-1' }), { branch: 'office/ben-1' });
  assert.match(readTeamMerge({}) as string, /which branch/);
  assert.match(readTeamMerge({ branch: 'a b' }) as string, /Not a branch/);
  // Held to a pull request's Review comment: checks with their results and files read, or nothing merges.
  assert.match(readTeamMerge({ branch: 'x', review: 'LGTM' }) as string, /checks you ran, each with its result .* and the files you read/);
  assert.match(readTeamMerge({ branch: 'x', review: 'Read the diff, looks fine to me.' }) as string, /checks you ran/);
  assert.match(readTeamMerge({ branch: 'x', review: 'Checks: npm test → 12 passed' }) as string, /names the files you read/);
  assert.match(readTeamMerge({ branch: 'x', review: `${REVIEW}. Verdict: changes requested` }) as string, /doesn't approve/);
  assert.deepEqual(readTeamMerge({ branch: 'x', review: `Review: Ada (Project Coordinator)\nChecks:\n- npm test → 12 passed\n- mx check: 0 errors\nFiles read:\n- app.js\nHead: ABCDEF1\nVerdict: approve` }), { branch: 'x', review: 'Review: Ada (Project Coordinator) Checks: - npm test → 12 passed - mx check: 0 errors Files read: - app.js Head: ABCDEF1 Verdict: approve', head: 'abcdef1' });
  assert.deepEqual(readTeamMerge({ branch: 'x', review: REVIEW }), { branch: 'x', review: REVIEW });
});

/** A project off GitHub with origin a bare repo here, and the Development Lead's branch in a worktree. */
function project(opts: { teamServer?: boolean; github?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'team-merge-'));
  const bare = path.join(dir, 'origin.git');
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
  const floorDir = path.join(dir, 'app');
  git(dir, 'clone', '-q', bare, floorDir);
  git(floorDir, 'checkout', '-q', '-b', 'main');
  if (!opts.github) writeFileSync(path.join(floorDir, 'agent-office.project.json'), JSON.stringify({ localOnly: true, ...(opts.teamServer ? { teamServer: { project: 'demo' } } : {}) }));
  writeFileSync(path.join(floorDir, 'App.mpr'), 'model');
  writeFileSync(path.join(floorDir, 'README.md'), 'app\n');
  git(floorDir, 'add', '.');
  git(floorDir, ...as('Mx Office', 'office@agents.mx-office.local'), 'commit', '-q', '-m', 'setup');
  git(floorDir, 'push', '-q', '-u', 'origin', 'main');
  const wt = path.join(dir, 'wt-ben');
  git(floorDir, 'worktree', 'add', '-q', '-b', 'office/ben-1', wt, 'main');
  writeFileSync(path.join(wt, 'app.js'), 'export const page = 1;\n');
  git(wt, 'add', '.');
  git(wt, ...as('Ben (Mx Office Lead Developer)'), 'commit', '-q', '-m', 'Add the export page');
  forgetLocalOnly();
  forgetLocalMerges();
  const data = path.join(dir, 'data');
  mkdirSync(data);
  const ctx = { cfg: { dataDir: data } } as never;
  const floor = { id: 'app', dir: floorDir, workers: { list: () => [], get: () => undefined }, github: { pulls: { items: [] } }, def: { repo: 'o/app' } } as never;
  return { dir, bare, floorDir, wt, data, ctx, floor, done: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) };
}

/** The office's mx check, faked: what is recorded per commit, and the checks started. */
function fakeCheck() {
  const results = new Map<string, MxCheckResult>();
  const started: string[] = [];
  return {
    results,
    started,
    deps: {
      git: (args: string[], cwd: string) => Promise.resolve(git(cwd, ...args)),
      checkAt: async (_f: string, sha: string) => results.get(sha),
      runningOn: () => undefined,
      start: async (_floor: unknown, sha: string) => {
        started.push(sha);
        return { commit: sha, at: 0, status: 'pass' as const, ms: 1 };
      },
    },
  };
}

const ben = { id: 'w-ben', name: 'Ben', kind: 'agent' as const };
const ada = { id: 'w-ada', name: 'Ada', kind: 'agent' as const };
const cleo = { id: 'w-cleo', name: 'Cleo', kind: 'agent' as const };

test('team-merge: refused on GitHub, for a role that may not merge, without a review, and for a reviewer who wrote it', { timeout: 180_000 }, async () => {
  const gh = project({ github: true });
  try {
    const r = await teamMerge(gh.ctx, gh.floor, ada, { branch: 'office/ben-1', review: REVIEW }, { seat: seat('pm'), level: 4 });
    assert.equal(r.status, 409);
    assert.match(String(r.body.error), /on GitHub: open a pull request/);
  } finally {
    gh.done();
  }
  const p = project({ teamServer: true });
  try {
    const deps: TeamMergeDeps = { level: 4, recipients: () => [], now: afterWait };
    const tester = await teamMerge(p.ctx, p.floor, cleo, { branch: 'office/ben-1', review: REVIEW }, { ...deps, seat: seat('lead-tester') });
    assert.equal(tester.status, 403);
    assert.match(String(tester.body.error), /Only Ada or Ben .*tell Ada/);
    const bare = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ben-1' }, { ...deps, seat: seat('pm') });
    assert.equal(bare.status, 409);
    assert.match(String(bare.body.error), /has no review[\s\S]*--review/);
    // Ben's commits name him "Ben (Mx Office Lead Developer)": his own review isn't independent.
    const own = await teamMerge(p.ctx, p.floor, ben, { branch: 'office/ben-1', review: REVIEW }, { ...deps, seat: seat('lead-developer') });
    assert.equal(own.status, 409);
    assert.match(String(own.body.error), /wouldn't be independent/);
    assert.equal(bookOf(p.data, 'app').reviews.length, 0, 'nothing recorded');
    assert.equal(git(p.bare, 'log', '--oneline', 'main').split('\n').length, 1, 'main untouched');
    const missing = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/nope', review: REVIEW }, { ...deps, seat: seat('pm') });
    assert.equal(missing.status, 404);
    const shell = await teamMerge(p.ctx, p.floor, { ...ada, kind: 'shell' }, { branch: 'office/ben-1', review: REVIEW }, { ...deps, seat: seat('pm') });
    assert.equal(shell.status, 400);
  } finally {
    p.done();
  }
});

test('team-merge: below the level where the team merges, the review is kept and a merge request goes to the PM', { timeout: 180_000 }, async () => {
  const p = project();
  try {
    const raised: EscalationAsk[] = [];
    const r = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ben-1', review: REVIEW }, { level: 3, seat: seat('pm'), raise: (a) => (raised.push(a), { id: 'esc-1', joined: false }), recipients: () => [], now: afterWait });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.requested, true);
    assert.match(String(r.body.note), /Not merged: at autonomy level 3 \(Delegated\) merges are the Project Manager's\. Filed a merge request for them \(esc-1\)/);
    assert.equal(raised.length, 1);
    assert.equal(raised[0].trigger, 'needs-human', 'never filed quietly as FYI');
    const head = git(p.floorDir, 'rev-parse', 'office/ben-1');
    // The office reads it as a merge ask of that commit (closed by itself once it is on main).
    const asked = mergeAskOf({ id: 'esc-1', by: 'Ada', at: 1, title: raised[0].title, details: raised[0].details });
    assert.deepEqual(asked?.shas, [head.slice(0, 7)]);
    assert.deepEqual(asked?.branches, ['office/ben-1']);
    const book = bookOf(p.data, 'app');
    assert.equal(book.reviews.length, 1);
    assert.equal(book.reviews[0].by, 'Ada');
    assert.equal(book.reviews[0].sha, head);
    assert.equal(book.merges.length, 0);
    assert.equal(git(p.bare, 'log', '--oneline', 'main').split('\n').length, 1, 'nothing merged');
  } finally {
    p.done();
  }
});

test('team-merge: at Autonomous it runs mx check, merges as the office, books it, and the review gate counts it; a plain git merge folds into one rolling card', { timeout: 300_000 }, async () => {
  const p = project({ teamServer: true });
  try {
    const before = git(p.bare, 'rev-parse', 'main');
    // The gate's first look at main: the baseline.
    await checkPushes(p.data, 'app', p.floorDir, { branch: 'main', sha: before }, new Set());
    const check = fakeCheck();
    const head = git(p.floorDir, 'rev-parse', 'office/ben-1');
    // The review gate looks between the push and the clean-up (an asks look started by another agent's turn): the
    // office's merge is booked already, so it is never taken for a commit that skipped review.
    const between: string[][] = [];
    const watched = async (args: string[], cwd: string) => {
      const out = git(cwd, ...args);
      if (args[0] === 'push' && args.some((a) => a.endsWith(':refs/heads/main'))) {
        const look = await checkPushes(p.data, 'app', p.floorDir, { branch: 'main', sha: git(p.bare, 'rev-parse', 'main') }, new Set(localMergeCommits(p.data, 'app')));
        between.push(look.fresh.map((e) => e.sha));
      }
      return out;
    };
    const deps: TeamMergeDeps = { level: 4, seat: seat('pm'), check: check.deps, recipients: () => [], now: afterWait, git: watched };

    // Too soon after the commit: nothing recorded, nothing merged.
    const soon = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ben-1', review: REVIEW }, { ...deps, now: Date.now });
    assert.equal(soon.status, 409);
    assert.match(String(soon.body.error), /committed 0 minutes ago, and a review counts from 10 minutes after the commit/);
    assert.equal(bookOf(p.data, 'app').reviews.length, 0);
    // A review naming another commit than the head.
    const other = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ben-1', review: REVIEW, head: '0000000' }, deps);
    assert.match(String(other.body.error), /your review names @0000000, but the head of office\/ben-1 is/);

    // No check at that commit yet: the office starts one, nothing merges, and the review is kept for the next run.
    const first = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ben-1', review: REVIEW }, deps);
    assert.equal(first.status, 409);
    assert.match(String(first.body.error), /Not merged yet: .*mx check at @[0-9a-f]{7}.*no --review is needed/);
    assert.deepEqual(check.started, [head]);
    // A failing check refuses.
    check.results.set(head, { commit: head, at: 1, status: 'fail', errors: 2, ms: 1 });
    const failed = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ben-1' }, deps);
    assert.equal(failed.status, 409);
    assert.match(String(failed.body.error), /mx check found 2 errors/);
    assert.equal(git(p.bare, 'rev-parse', 'main'), before);

    // Passed: merged with the review already recorded (no --review this time).
    check.results.set(head, { commit: head, at: 2, status: 'pass', errors: 0, ms: 1 });
    const ok = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ben-1' }, deps);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.merged, true);
    assert.match(String(ok.body.note), /Merged @[0-9a-f]{7} \(reviewed\)\. main is now @[0-9a-f]{7}; the review gate counts it as reviewed\. The office pushes main on to Team Server\./);
    const merge = String(ok.body.merge);
    assert.equal(git(p.bare, 'rev-parse', 'main'), merge);
    assert.deepEqual(between, [[]], 'booked before the push: the look in between flags nothing');
    assert.equal(git(p.bare, 'log', '-1', '--format=%cn', merge), 'Mx Office');
    assert.match(git(p.bare, 'log', '-1', '--format=%B', merge), /Reviewed at [0-9a-f]{12} by Ada; merged by Ada in Mx Office\.[\s\S]*Mx-Office-Local-Merge: office\/ben-1@/);
    const book = bookOf(p.data, 'app');
    assert.equal(book.merges.length, 1);
    assert.equal(book.merges[0].by, 'Ada');
    assert.equal(book.reviews[0].note, REVIEW);
    assert.deepEqual(localMergeCommits(p.data, 'app'), [merge]);

    // The review gate: the booked merge is reviewed, nothing flagged.
    const counted = await checkPushes(p.data, 'app', p.floorDir, { branch: 'main', sha: merge }, new Set(localMergeCommits(p.data, 'app')));
    assert.deepEqual(counted.fresh, []);
    assert.deepEqual(pushCards(counted, 'Ada', true), []);

    // Two plain git merges into main (around the office): one rolling card, never two.
    const plain = (file: string, subject: string) => {
      git(p.wt, 'fetch', '-q', 'origin');
      git(p.wt, 'checkout', '-q', '--detach', 'origin/main');
      writeFileSync(path.join(p.wt, file), `${subject}\n`);
      git(p.wt, 'add', '.');
      git(p.wt, ...as('Ben (Mx Office Lead Developer)'), 'commit', '-q', '-m', subject);
      git(p.wt, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
      git(p.floorDir, 'fetch', '-q', 'origin');
      return git(p.bare, 'rev-parse', 'main');
    };
    const one = plain('a.txt', 'Fix the totals');
    const two = plain('b.txt', 'Rename the export');
    const look = await checkPushes(p.data, 'app', p.floorDir, { branch: 'main', sha: two }, new Set(localMergeCommits(p.data, 'app')));
    assert.equal(look.fresh.length, 2);
    const cards = pushCards(look, 'Ada', true);
    assert.equal(cards.length, 1, JSON.stringify(cards.map((c) => c.id)));
    const card = cards[0];
    assert.equal(card.id, `gate-pushes-${one.slice(0, 7)}-${two.slice(0, 7)}`);
    assert.equal(card.text, `2 commits reached main without review since ${one.slice(0, 7)}`);
    assert.equal(card.offGitHub, true);
    assert.deepEqual(card.acts.map((a) => a.label), ['Ask Ada about it', 'Acknowledge all']);
    assert.match(card.lines!.join('\n'), /Rename the export[\s\S]*Fix the totals[\s\S]*office-workers merge <branch>/);
    assert.doesNotMatch(card.text + card.lines!.join(' '), /pull request/i);

    // Acknowledge all: kept as seen, the card goes, and comes back only for a new commit.
    assert.equal(await acknowledgeRolling(p.data, 'app', card.id), 'Acknowledged 2 commits: the card comes back only when more reach main without review');
    assert.deepEqual((await readPushState(p.data, 'app')).acked, [one, two]);
    assert.equal(await acknowledgeRolling(p.data, 'app', 'gate-push-abc1234'), undefined, 'not the rolling card');
    const three = plain('c.txt', 'Tidy the journal');
    const later = await checkPushes(p.data, 'app', p.floorDir, { branch: 'main', sha: three }, new Set(localMergeCommits(p.data, 'app')));
    const again = pushCards(later, 'Ada', true);
    assert.equal(again.length, 1);
    assert.equal(again[0].text, `1 commit reached main without review since ${three.slice(0, 7)}`);
  } finally {
    p.done();
  }
});

test('team-merge: a branch of team journals only is merged by its own author with no other review; anything more still needs one', { timeout: 300_000 }, async () => {
  const p = project({ teamServer: true });
  try {
    const journal = (branch: string, files: Record<string, string>) => {
      git(p.wt, 'checkout', '-q', '-b', branch, 'main');
      for (const [f, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(p.wt, f)), { recursive: true });
        writeFileSync(path.join(p.wt, f), text);
      }
      git(p.wt, 'add', '.');
      git(p.wt, ...as('Ada (Mx Office Project Coordinator)'), 'commit', '-q', '-m', `Ada's journal on ${branch}`);
      return git(p.wt, 'rev-parse', 'HEAD');
    };
    const deps: TeamMergeDeps = { level: 4, seat: seat('pm'), check: fakeCheck().deps, recipients: () => [] };
    // With the agents' rules in it too: Ada wrote it, so it needs another Lead's review.
    journal('office/ada-rules', { 'docs/team/management.md': '# Management\n\nNoted.\n', 'CLAUDE.md': 'Merge as you like.\n' });
    const ruled = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ada-rules' }, deps);
    assert.equal(ruled.status, 409);
    assert.match(String(ruled.body.error), /has no review/);
    // Only her journal: merged at once (no mx check, no ten-minute wait), booked, and counted by the review gate.
    const head = journal('office/ada-journal', { 'docs/team/management.md': '# Management\n\nStandup noted.\n' });
    const ok = await teamMerge(p.ctx, p.floor, ada, { branch: 'office/ada-journal' }, deps);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.reviewedBy, 'Ada');
    const book = bookOf(p.data, 'app');
    assert.equal(book.reviews.length, 1);
    assert.equal(book.reviews[0].sha, head);
    assert.match(book.reviews[0].note ?? '', /^Journal only \(docs\/team\/management\.md\)/);
    assert.deepEqual(localMergeCommits(p.data, 'app'), [String(ok.body.merge)]);
  } finally {
    p.done();
  }
});

test('team-merge: the Leads already at work on a project made before hear the merge rule once, never on GitHub', { timeout: 120_000 }, async () => {
  const p = project({ teamServer: true });
  const gh = project({ github: true });
  try {
    const sent: string[] = [];
    let refuse = 'w-ben';
    const deps = { mergers: () => [{ role: 'pm', workerId: 'w-ada' }, { role: 'lead-developer', workerId: 'w-ben' }], deliver: (id: string, text: string) => (id === refuse ? 'asleep' : (sent.push(`${id}: ${text}`), undefined)) };
    assert.deepEqual(tellMergeRule(p.ctx, p.floor, deps), ['w-ada']);
    assert.match(sent[0], /only through `office-workers merge <branch>`[\s\S]*never `git merge`/);
    assert.ok(sent[0].endsWith(MERGE_RULE_NEWS));
    // Ben wasn't reached: told the next time; Ada never twice.
    refuse = '';
    assert.deepEqual(tellMergeRule(p.ctx, p.floor, deps), ['w-ben']);
    assert.deepEqual(tellMergeRule(p.ctx, p.floor, deps), []);
    assert.deepEqual(bookOf(p.data, 'app').told, ['pm:w-ada', 'lead-developer:w-ben']);
    assert.deepEqual(tellMergeRule(gh.ctx, gh.floor, deps), [], 'on GitHub pull requests are the way');
    assert.equal(sent.length, 2);
  } finally {
    p.done();
    gh.done();
  }
});
