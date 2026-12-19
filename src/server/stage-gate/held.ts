// The stages each project's unapproved agent waivers hold back (shared/stage-gate.ts heldStages), kept in memory per
// floor folder for the readers that can't wait on git: the setup view (wizard/setup.ts) applies them to gate-check's
// verdicts through gate-play.ts holdWaivers, and every stage display, autonomy by stage and the budget read that view.
// Set by the stage gate's look (./index.ts) and from its file at the office's start. No imports, so the wizard can read it.

const held = new Map<string, readonly string[]>();
const modes = new Map<string, readonly string[]>();
const approved = new Map<string, readonly string[]>();

/** The stages whose WAIVED doesn't count as done on the project in `dir` (none until the stage gate has looked). */
export const heldFor = (dir: string | undefined): readonly string[] => (dir ? (held.get(dir) ?? []) : []);

/** The stages whose "not owed (mode: …)" WAIVED doesn't count as done: a `Build type:` / `Entry mode:` line changed mid-project, not approved. */
export const heldModesFor = (dir: string | undefined): readonly string[] => (dir ? (modes.get(dir) ?? []) : []);

/** The stages an approved (or project-start) waiver covers on the project in `dir`: clear for the Build hold. */
export const approvedFor = (dir: string | undefined): readonly string[] => (dir ? (approved.get(dir) ?? []) : []);

const put = (m: Map<string, readonly string[]>, dir: string, v: readonly string[]) => (v.length ? m.set(dir, [...v]) : m.delete(dir));

/** What the stage gate found for `dir`; true when the held stages (or the held mode stages) changed. */
export function setHeld(dir: string, stages: readonly string[], ok: readonly string[] = [], modeStages: readonly string[] = []): boolean {
  const before = `${(held.get(dir) ?? []).join(',')}|${(modes.get(dir) ?? []).join(',')}`;
  put(held, dir, stages);
  put(modes, dir, modeStages);
  put(approved, dir, ok);
  return before !== `${stages.join(',')}|${modeStages.join(',')}`;
}

/** Lets go of a project's entry (deleted, or the tests). */
export function dropHeld(dir: string): void {
  held.delete(dir);
  modes.delete(dir);
  approved.delete(dir);
}
