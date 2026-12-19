// What the pages say about a profile: where it is, an assignment's dates and how it ended, its roles.

import { ROLE_BY_ID, type RoleId } from '../../../shared/roster/roles';
import type { Assignment, AssignmentEnd, NeedsMove, ProfileView } from '../../../shared/profiles';

export const roleTitle = (r: RoleId) => ROLE_BY_ID.get(r)?.title ?? r;
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const ENDED: Record<AssignmentEnd, string> = { moved: 'moved to another project', replaced: 'seat given to another agent', 'project-removed': 'project removed' };

/** "4 Oct 2026 – 9 Oct 2026 · moved to another project", or "since 4 Oct 2026". */
export function periodText(a: Assignment): string {
  return a.end !== undefined ? `${day(a.start)} – ${day(a.end)}${a.ended ? ` · ${ENDED[a.ended]}` : ''}` : `since ${day(a.start)}`;
}

/** "Working on Travel approval (Lead Developer)", "Benched on …", "Moving to …", "Not on a project". */
export function whereText(p: ProfileView): string {
  const w = p.where;
  if (w.kind === 'free') return 'Not on a project';
  const verb = w.kind === 'working' ? 'Working on' : w.kind === 'benched' ? 'Benched on' : 'Moving to';
  return `${verb} ${w.project} (${roleTitle(w.role)})`;
}

export const rolesText = (p: ProfileView) => p.roles.map(roleTitle).join(', ') || 'No role yet';

/** Its projects, newest first, each with its dates: "Welcome desk (since …), Travel approval (… – …)". */
export function projectsText(p: ProfileView, names: (floor: string, fallback: string) => string = (_f, n) => n): string {
  return [...p.assignments].reverse().map((a) => `${names(a.floor, a.project)} (${periodText(a)})`).join('; ');
}

const FREE_FIRST: Record<ProfileView['where']['kind'], number> = { free: 0, benched: 1, working: 2, moving: 3 };

/** The rows in the order shown: agents that held this role first, then those from other projects, the free ones before the busy; never the seat's own agent. */
export function hireOrder(list: readonly ProfileView[], floor: string, role: RoleId): ProfileView[] {
  const others = list.filter((p) => !(p.where.kind !== 'free' && p.where.floor === floor && p.where.role === role));
  const held = (p: ProfileView) => (p.roles.includes(role) ? 0 : 1);
  const here = (p: ProfileView) => (p.where.kind !== 'free' && p.where.floor === floor ? 1 : 0);
  return [...others].sort((a, b) => held(a) - held(b) || here(a) - here(b) || FREE_FIRST[a.where.kind] - FREE_FIRST[b.where.kind] || a.label.localeCompare(b.label));
}

/**
 * Whether a profile is this project's for the hire dialog: it holds or held a seat here, or has never been on
 * any project. The rest belong to other projects and show only behind "Show agents from other projects".
 */
export function ofThisProject(p: ProfileView, floor: string): boolean {
  if (p.where.kind !== 'free') return p.where.floor === floor || p.assignments.some((a) => a.floor === floor);
  return !p.assignments.length || p.assignments.some((a) => a.floor === floor);
}

/** The project badge of an agent from another project: where it is now, else where it last was. */
export function projectBadge(p: ProfileView): string | undefined {
  return p.where.kind !== 'free' ? p.where.project : p.assignments.at(-1)?.project;
}

/** The hire dialog's rows: this project's agents, and the other projects' too when `others` (each list in hireOrder's order). */
export function pickerRows(list: readonly ProfileView[], floor: string, role: RoleId, others: boolean): { rows: ProfileView[]; hidden: number } {
  const all = hireOrder(list, floor, role);
  const here = all.filter((p) => ofThisProject(p, floor));
  const away = all.filter((p) => !ofThisProject(p, floor));
  return others ? { rows: [...here, ...away], hidden: 0 } : { rows: here, hidden: away.length };
}

/** The Move confirmation's lines: the effect on the source project, then here. */
export function moveLines(n: NeedsMove): string[] {
  const src = `${n.from.project}`;
  return [
    n.from.status === 'active' ? `On ${src}, ${n.name} is asked to write a handoff note and lessons, then benched. The note stays with ${src}.` : `${n.name} is benched on ${src} (no session there now).`,
    `Then ${n.name} is hired here as ${roleTitle(n.to.role)} in a fresh session with this project’s Playbook. Nothing from ${src} comes along: no session, handoff, journal or your notes.`,
    `${src}’s ${roleTitle(n.from.role)} seat is then open: its next hire there is someone new.`,
    `${n.name} can’t work on both projects at once.`,
    ...(n.from.status === 'active' ? [`If ${n.name} is in the middle of something there, the bench is refused and nothing changes.`] : []),
  ];
}
