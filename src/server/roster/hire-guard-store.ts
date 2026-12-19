// The helper hires of each project (hire-guard.ts), at <data>/hire-guard/<floor>.json → { allow?, requests, hired }:
// the hires agents asked for and what became of them (waiting for the Project Manager, approved with the worker
// it became, rejected with why), the workers agents hired (the "off-team · hired by …" tag), and the project's
// own answer to "may agents hire without asking". Read once per floor and written atomically on every change,
// so a card waiting for the Project Manager survives a restart. Synchronous: the roster's view reads it.
// Also what the others take from it: the roster its approval cards and its "Not on the team" list, the budget
// the "Off-team · hired by …" role, and the Agents page the same label. A worker the guard has no record of (one
// hired before it, or by a person) is told by who created it.

import path from 'node:path';
import { readJsonStoreSync, valueOr } from '../durable/read.js';
import { writeJsonDurableSync } from '../durable/write.js';
import type { HireCard, OffTeamWorker } from '../../shared/roster/helper-hires.js';
import { helperHiresAllowed, offTeamLabel } from '../../shared/roster/helper-hires.js';
import type { AutonomyLevel } from '../../shared/roster/autonomy.js';
import type { ApprovalItem } from '../../shared/roster/types.js';
import type { RankingReport } from '../../shared/ranking/report.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { DESK_BY_ID } from '../../shared/layout.js';
import { ROLES, type RoleId } from '../../shared/roster/roles.js';
import { everHired, type RosterData } from './store.js';
import type { HireRequest } from '../office-workers.js';

export type HireStatus = 'pending' | 'approved' | 'rejected';

/** One hire an agent asked for. */
export interface HireAskRecord {
  id: string;
  floor: string;
  at: number;
  /** The asking agent's worker id, and the account it runs as (the helper runs as the same one). */
  byWorkerId: string;
  /** The asking agent's role on the team, when it is a member: its answer reaches the member's worker of the day. */
  byRole?: RoleId;
  owner?: string;
  /** The request as the hire route read it, its provider and model written in (HireGuard.resolve): Approve starts exactly this. */
  ask: HireRequest;
  card: HireCard;
  status: HireStatus;
  decidedBy?: string;
  decidedAt?: number;
  reason?: string;
  /** The worker it became, once approved. */
  workerId?: string;
  workerName?: string;
}

export interface HireGuardData {
  /** The project's own answer to "may agents hire helpers without asking" (helper-hires.ts); unset follows the level's row. */
  allow?: boolean;
  requests: HireAskRecord[];
  hired: OffTeamWorker[];
}

/** At most this many requests and hired workers per project are kept (the oldest decided ones go first). */
const KEPT = 200;

const clean = (v: unknown): HireGuardData => {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<HireGuardData>;
  const requests = Array.isArray(o.requests) ? o.requests.filter((r): r is HireAskRecord => !!r && typeof r.id === 'string' && typeof r.byWorkerId === 'string' && !!r.ask && typeof r.ask.prompt === 'string' && !!r.card) : [];
  const hired = Array.isArray(o.hired) ? o.hired.filter((h): h is OffTeamWorker => !!h && typeof h.workerId === 'string' && typeof h.by === 'string') : [];
  return { ...(typeof o.allow === 'boolean' ? { allow: o.allow } : {}), requests, hired };
};

const cache = new Map<string, HireGuardData>();

const fileOf = (dataDir: string, floor: string) => path.join(dataDir, 'hire-guard', `${floor.replace(/[^A-Za-z0-9_-]/g, '_')}.json`);

/** The project's helper hires, read from disk the first time. */
export function guardData(dataDir: string, floor: string): HireGuardData {
  const file = fileOf(dataDir, floor);
  let d = cache.get(file);
  if (!d) {
    d = clean(valueOr(readJsonStoreSync(file), undefined));
    cache.set(file, d);
  }
  return d;
}

/** Writes the project's file now (after a change to what guardData gave). */
export function saveGuard(dataDir: string, floor: string) {
  const d = guardData(dataDir, floor);
  while (d.requests.length > KEPT) {
    const old = d.requests.findIndex((r) => r.status !== 'pending');
    d.requests.splice(old >= 0 ? old : 0, 1);
  }
  if (d.hired.length > KEPT) d.hired.splice(0, d.hired.length - KEPT);
  writeJsonDurableSync(fileOf(dataDir, floor), d);
}

/** Forgets what was read (the tests' restart). */
export function forgetGuardCache() {
  cache.clear();
}

/** guardData for the roster's view, which never fails over it: nothing when the file can't be read now (durable/read.ts). */
function viewData(dataDir: string, floor: string): HireGuardData {
  try {
    return guardData(dataDir, floor);
  } catch {
    return { requests: [], hired: [] };
  }
}

/** Whether agents on the floor hire without asking at `level`, and the project's own answer if it gave one. */
export function helperHiresOf(dataDir: string, floor: string, level: AutonomyLevel): { allowed: boolean; override?: boolean } {
  const allow = viewData(dataDir, floor).allow;
  return { allowed: helperHiresAllowed(level, allow), ...(allow !== undefined ? { override: allow } : {}) };
}

/** The approval cards: every hire still waiting for the Project Manager, oldest first. */
export function hireApprovals(dataDir: string, floor: string): ApprovalItem[] {
  return viewData(dataDir, floor)
    .requests.filter((r) => r.status === 'pending')
    .map((r) => ({ id: `h-${r.id}`, kind: 'hire', title: `${r.card.by} asks to hire a helper on ${r.card.model}`, detail: `${r.card.by}${r.card.byRole ? ` (${r.card.byRole})` : ''} · ${r.card.desk} — ${r.card.why}`, hireId: r.id, hire: r.card, at: r.at }));
}

/** What the office knows of a worker on the floor, for one the guard has no record of (an earlier or a person's hire). */
export interface LiveHire {
  name: string;
  createdBy: string;
  createdAt: number;
  /** Whether `createdBy` is an agent's name (a member's or a worker's on the floor) rather than a person's. */
  byAgent: boolean;
}

/** Who hired a worker on the floor (`workerId`) that isn't on the team: the guard's record, else what `live` says. */
export function hiredByOf(dataDir: string, floor: string, workerId: string, live?: LiveHire): OffTeamWorker | undefined {
  const rec = viewData(dataDir, floor).hired.find((h) => h.workerId === workerId);
  if (rec) return rec;
  if (!live) return undefined;
  // A task the queue seated says "<who> (queue)".
  const by = live.createdBy.replace(/ \(queue\)$/, '') || 'someone';
  return { workerId, name: live.name, by, at: live.createdAt, ...(live.byAgent ? {} : { byPerson: true }) };
}

/**
 * Everyone at a desk on a project with a team who isn't one of it (`isMember`), in the Team tab's "Not on the
 * team" strip: the workers agents hired (the guard's records) and any other agent at a desk, a person's hire
 * or one an agent hired before the guard, by who created it (an agent when `agents` has that name). Board
 * agents at their stations, meeting seats and shells aren't hires.
 */
export function offTeamOf(dataDir: string, floor: string, workers: readonly WorkerInfo[], isMember: (workerId: string) => boolean, agents: ReadonlySet<string>): OffTeamWorker[] {
  return workers
    .filter((w) => isHire(w) && !isMember(w.id))
    .map((w) => hiredByOf(dataDir, floor, w.id, liveHire(w, agents))!);
}

/** Whether a worker is someone's hire: an agent at a desk or bean bag (not a board agent at its station, a meeting seat or a shell). */
export const isHire = (w: Pick<WorkerInfo, 'kind' | 'deskId'>): boolean => w.kind === 'agent' && !DESK_BY_ID.get(w.deskId)?.station && !DESK_BY_ID.get(w.deskId)?.room;

/** Whether the floor has a project team: someone on its roster was ever hired. */
export const hasTeam = (d: Pick<RosterData, 'members'>): boolean => ROLES.some((r) => !!d.members[r.id] && everHired(d.members[r.id]));

/** The names on the floor that are agents': the members' and the workers' at its desks. */
export const agentNamesOf = (d: Pick<RosterData, 'members'>, workers: readonly Pick<WorkerInfo, 'name'>[]): Set<string> =>
  new Set([...ROLES.map((r) => d.members[r.id]?.name).filter((n): n is string => !!n), ...workers.map((w) => w.name)]);

/** A worker as LiveHire, `agents` being the names that are agents'. */
export const liveHire = (w: Pick<WorkerInfo, 'name' | 'createdBy' | 'createdAt'>, agents: ReadonlySet<string>): LiveHire => ({ name: w.name, createdBy: w.createdBy, createdAt: w.createdAt, byAgent: agents.has(w.createdBy.replace(/ \(queue\)$/, '')) });

/** The role a worker off the team has in the budget and on the Agents page: "Off-team · hired by …" (an agent's hire), "Not on the team · hired by …" (a person's). */
export function offTeamRole(dataDir: string, floor: string, workerId: string, live?: LiveHire): string | undefined {
  const h = hiredByOf(dataDir, floor, workerId, live);
  return h ? offTeamLabel(h.by, h.byPerson) : undefined;
}

/**
 * The Agents page's report with each worker off the team labelled so (a copy: the report is cached). `live`
 * gives what the office knows of a worker still on a project with a team (off-team.ts), for one the guard has
 * no record of.
 */
export function offTeamRanking(dataDir: string, r: RankingReport, live: (floor: string, workerId: string) => LiveHire | undefined = () => undefined): RankingReport {
  let changed = false;
  const workers = r.workers.map((w) => {
    const label = w.role === 'worker' ? w.workerIds.map((id) => offTeamRole(dataDir, w.floor, id, live(w.floor, id))).find(Boolean) : undefined;
    if (!label) return w;
    changed = true;
    return { ...w, roleLabel: label };
  });
  return changed ? { ...r, workers } : r;
}
