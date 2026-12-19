// office-workers merge: the team merging a reviewed branch into main on a project off GitHub (Mendix Team Server, or
// kept on this machine), where there are no pull requests (src/server/local-merge/team.ts). The member covering
// Management or the Development Lead runs it, at an autonomy level where the team merges (Autonomous): the office
// checks the branch head's review (or records the one given with --review: its checks with their results and the files
// read, as a pull request's Review comment; a branch of team journals only needs none), runs mx check at that commit, merges it
// with --no-ff as the office and books it, so the review gate counts it as reviewed. Where merges are the Project
// Manager's, it files a merge request for them instead. office-workers.js imports the parts below. Plain Node, no
// dependencies.

export const MERGE_USAGE = `  office-workers merge <branch> [--review "…"]  merge a reviewed branch's head into main on a project
                                                off GitHub (Team Server or this machine): the office
                                                runs mx check and the merge, never plain git. --review:
                                                your review when none is recorded, as a PR's Review
                                                comment: "Checks: npm test → 12 passed; mx check → 0
                                                errors. Files read: app.js; docs/x.md" (optional Head:
                                                <sha>), 10 minutes or more after the commit. A branch of
                                                team journals only (docs/team/*.md) needs no review.
                                                Where merges are the Project Manager's, files a merge
                                                request`;

export const MERGE_TOOL = {
  name: 'merge_branch',
  title: 'Merge a reviewed branch (projects off GitHub)',
  description:
    'Merges the head of a reviewed branch into main on a project that is not on GitHub (Mendix Team Server, or kept on this machine), where there are no pull requests. Only the member covering Management or the Development Lead, ' +
    "at an autonomy level where the team merges (Autonomous). The head needs a review: one recorded already, or yours in `review`, written as a pull request's Review comment: `Checks: npm test → 12 passed; mx check → 0 errors. Files read: app.js; docs/x.md` (an optional `Head: <sha>` must be the head), never on commits you wrote and never within 10 minutes of the head's commit. A branch that changes only team journals (docs/team/*.md) needs no review. The office runs mx check at that commit and merges it with --no-ff as the office, so the review gate counts it as reviewed. " +
    "Where merges are the Project Manager's, it files a merge request for them instead. Never merge into main with plain git on such a project.",
  inputSchema: {
    type: 'object',
    properties: {
      branch: { type: 'string', description: 'The branch whose head to merge (office/ada-1).' },
      review: { type: 'string', description: 'Your review of its head when none is recorded: "Checks: <command> → <result>; … Files read: <file>; …" (optional "Head: <sha>").' },
    },
    required: ['branch'],
    additionalProperties: false,
  },
  annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

/** What the office answered, in words. */
export function formatMerge(answer) {
  return answer?.note ?? (answer?.merged ? `Merged ${answer.branch} as @${String(answer.merge ?? '').slice(0, 7)}.` : 'Done.');
}

/**
 * The arguments after `merge`. Throws `UsageError` (passed in, so the caller's usage is shown).
 * @param {string[]} args
 * @param {new (msg: string) => Error} UsageError
 */
export function parseMerge(args, UsageError) {
  const words = [];
  let review;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') json = true;
    else if (a === '--review') {
      if (i + 1 >= args.length) throw new UsageError('--review needs your review: "Checks: <command> → <result>; … Files read: <file>; …"');
      review = args[++i];
    } else if (a.startsWith('--review=')) review = a.slice('--review='.length);
    else if (a.startsWith('-')) throw new UsageError(`Unknown option: ${a}`);
    else words.push(a);
  }
  if (words.length !== 1) throw new UsageError('merge takes one branch: office-workers merge <branch> [--review "…"]');
  return { cmd: 'merge', branch: words[0], ...(review !== undefined ? { review } : {}), json };
}
