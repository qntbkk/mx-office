// The merge rule off GitHub for the team already at work (review, Dec 2026). A new project gets it in its CLAUDE.md
// (wizard/local-only.ts) and a new hire in its hire line (local-only.ts), but a project made before keeps its old
// CLAUDE.md block ("the Lead merges it into main locally (`git merge --no-ff`)"), and its Leads went on merging with
// plain git: every such commit landed on the review gate's rolling card. The office doesn't rewrite the project's
// CLAUDE.md on main (that would be one more commit around the merge, pushed on to Team Server); instead, the first
// time the review gate sees a commit reach main around the office's merge on a project off GitHub, each active member
// covering Management or Development is told the rule, once, as the office's own words (held for the end of a turn,
// an asleep agent not woken: told the next time). Kept in the local-merge book (`told`, `<role>:<worker id>`).

import type { Floor } from '../floor.js';
import type { Ctx } from '../office/context.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import { offGitHubAt } from '../local-only.js';
import { TEAM_MERGERS } from '../../shared/roster/autonomy.js';
import { bookOf, saveBook } from './index.js';
import { REVIEW_SHAPE } from './team.js';

/** What each merger is told. */
export const MERGE_RULE_NEWS = [
  'The office: this project is not on GitHub, and from now on reviewed branches go into main only through `office-workers merge <branch>` (MCP merge_branch), never `git merge` or a push of main with plain git, whatever the project\'s CLAUDE.md still says about merging locally.',
  `The office checks the head's review (or records yours: ${REVIEW_SHAPE}; never on commits you wrote, and a branch of team journals only needs none), runs mx check, merges with --no-ff, pushes main and books it, so the review gate counts it. Where merges are the Project Manager's, the same command files a merge request for them.`,
].join('\n');

/** Seams for the tests: who merges (role and worker), and the delivery (undefined when it went in or was held, else why not). */
export interface RuleNewsDeps {
  mergers?: () => { role: string; workerId: string }[];
  deliver?: (workerId: string, text: string, id: string) => string | undefined;
}

function mergersOf(ctx: Ctx, floor: Floor): { role: string; workerId: string }[] {
  const d = rosterOf(ctx).data(floor.id);
  const out: { role: string; workerId: string }[] = [];
  for (const t of TEAM_MERGERS) {
    const role = d.coverage[t];
    const m = d.members[role];
    if (m?.phase === 'active' && m.workerId && !out.some((x) => x.role === role)) out.push({ role, workerId: m.workerId });
  }
  return out;
}

function deliverOf(ctx: Ctx, floor: Floor) {
  return (workerId: string, text: string, id: string): string | undefined => {
    const w = floor.workers.get(workerId);
    if (!w || w.kind !== 'agent') return 'gone';
    const r = rosterOf(ctx).delivery.send(teamFloor(ctx, floor), w, text, { origin: 'office', id, resume: false });
    return r.status === 'refused' ? r.why : undefined;
  };
}

/** A commit reached main around the office's merge on `floor`: the mergers not told yet hear the rule. The names told; never throws. */
export function tellMergeRule(ctx: Ctx, floor: Floor, deps: RuleNewsDeps = {}): string[] {
  const told: string[] = [];
  try {
    if (!offGitHubAt(floor.dir)) return told;
    const book = bookOf(ctx.cfg.dataDir, floor.id);
    const deliver = deps.deliver ?? deliverOf(ctx, floor);
    let changed = false;
    for (const m of deps.mergers ? deps.mergers() : mergersOf(ctx, floor)) {
      const key = `${m.role}:${m.workerId}`;
      if (book.told?.includes(key)) continue;
      if (deliver(m.workerId, MERGE_RULE_NEWS, `local-merge-rule-${key}`)) continue;
      book.told = [...(book.told ?? []), key].slice(-50);
      told.push(m.workerId);
      changed = true;
    }
    if (changed) saveBook(ctx.cfg.dataDir, floor.id, book);
  } catch (err) {
    console.error(`agent-office: couldn't tell ${floor.id}'s Leads the merge rule: ${(err as Error)?.message ?? err}`);
  }
  return told;
}
