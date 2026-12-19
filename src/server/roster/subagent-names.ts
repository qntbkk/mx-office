// The Leads' subagents' first names in a floor's roster (shared/roster/subagent-names.ts): every subagent
// the floor has (each team member's defined ones, by the team's coverage, those with a record, and those
// only seen at work) named once and kept in the roster file's `subagentNames`. A roster saved before names
// gets them on load; a subagent seen for the first time gets its own when it's first asked for. A Lead
// that isn't on the team (the Solo Lead of an Enterprise team) has no names until it has a subagent at work.

import { LEADS, ROLES, type RoleId } from '../../shared/roster/roles.js';
import { subagentDefsOf } from '../../shared/roster/coverage.js';
import { assignSubagentNames, roleWord, subRef } from '../../shared/roster/subagent-names.js';
import type { RosterData } from './store.js';
import { subKey } from './subagent-store.js';
import { teamOf } from './coverage.js';

type Named = Pick<RosterData, 'subagentNames' | 'subagents' | 'subagentRuns' | 'coverage' | 'members' | 'shape'>;

/** Every subagent key the floor has: the team's Leads' defined ones, and every one with a record or seen at work. */
export function subagentKeys(d: Named): string[] {
  const keys = new Set<string>(Object.keys(d.subagents));
  const team = new Set(teamOf(d).map((r) => r.id));
  for (const lead of LEADS) if (team.has(lead.id)) for (const s of subagentDefsOf(d.coverage, lead.id)) keys.add(subKey(lead.id, s.id));
  for (const r of d.subagentRuns) if (r.lead !== 'pm') keys.add(subKey(r.lead, r.name));
  return [...keys];
}

/** The Leads' (and the Coordinator's) names, which no subagent may share. */
export const memberNames = (d: Pick<RosterData, 'members'>) => ROLES.map((r) => d.members[r.id].name);

/**
 * Names every subagent that has none (or whose name clashes), and drops the names of an off-team Lead's
 * subagents that have no record and were never seen at work: true when any changed, for the caller to save.
 */
export function ensureSubagentNames(d: Named, extra: string[] = []): boolean {
  const keys = [...subagentKeys(d), ...extra];
  const team = new Set<string>(teamOf(d).map((r) => r.id));
  const off = Object.keys(d.subagentNames).filter((k) => !team.has(k.split('/')[0]) && !keys.includes(k));
  for (const k of off) delete d.subagentNames[k];
  return assignSubagentNames(d.subagentNames, keys, memberNames(d)) || off.length > 0;
}

/** The first name of `lead`'s subagent `type`, naming it now when it's new (`named` says so, for a save). */
export function subagentFirstName(d: Named, lead: RoleId, type: string, named?: () => void): string {
  const key = subKey(lead, type);
  if (!d.subagentNames[key] && ensureSubagentNames(d, [key])) named?.();
  return d.subagentNames[key];
}

/**
 * Whether `type` is one of `lead`'s team subagents (the team's coverage defines it), not an ad-hoc helper
 * (general-purpose, Explore, one the Lead made for a job), which goes by its type and no person's name
 * wherever it's shown or said: the Team tab, the approvals, its detail, the 2D view, the activity and the
 * Leads' own prompts.
 */
export const isTeamSubagent = (d: Pick<RosterData, 'coverage'>, lead: RoleId, type: string): boolean => subagentDefsOf(d.coverage, lead).some((s) => s.id === type);

/** The first name `lead`'s subagent `type` goes by; undefined for an ad-hoc helper (isTeamSubagent). */
export function shownFirstName(d: Named, lead: RoleId, type: string, named?: () => void): string | undefined {
  return isTeamSubagent(d, lead, type) ? subagentFirstName(d, lead, type, named) : undefined;
}

/** "Nia (tester)" for `lead`'s subagent `type` ("Nia (tester, Sonnet)" with `more`); an ad-hoc helper by its type. */
export const subagentRef = (d: Named, lead: RoleId, type: string, named?: () => void, more?: string) => subRef(shownFirstName(d, lead, type, named), type, more);

/** The floor's subagent names as people and the Leads see them (the roster view's `subagentNames`): an ad-hoc helper's is its type in words ("General-purpose"). */
export function shownNames(d: Pick<RosterData, 'subagentNames' | 'coverage'>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.subagentNames)) {
    const i = k.indexOf('/');
    const lead = k.slice(0, i) as RoleId;
    const type = k.slice(i + 1);
    out[k] = isTeamSubagent(d, lead, type) ? v : roleWord(type);
  }
  return out;
}

/** One Lead's subagents' first names by type, for its Playbook (playbooks.ts). */
export function namesOf(d: Pick<RosterData, 'subagentNames'>, lead: RoleId): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.subagentNames)) if (k.startsWith(`${lead}/`)) out[k.slice(lead.length + 1)] = v;
  return out;
}
