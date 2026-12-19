// What a helper hire would cost, for its approval card (hire-guard.ts): the median of what one worker on the
// same model family spent in a busy day, from this project's ledger first, then the office's other projects,
// else the default rates the budget plan was set from (shared/budget/plan.ts: an Opus Lead's busy day $8-15,
// a Sonnet one's $3-7). The ledger keeps days, not hours, so the hour is a busy day over BUSY_HOURS. Pure.

import type { AgentInfo, SpendRow } from '../../shared/budget/types.js';
import type { HireEstimate } from '../../shared/roster/helper-hires.js';

/** The hours of work a busy agent-day in the ledger stands for, to give a figure per hour. */
export const BUSY_HOURS = 4;
/** Fewer agent-days than this on a family isn't enough to go on. */
const MIN_DAYS = 3;
/** An agent-day under this was barely a start (a hire sent home, a question): left out. */
const MIN_DAY_USD = 0.5;
/** The busy day per family when the ledgers have too little. */
export const DEFAULT_DAY_USD: Record<string, number> = { opus: 12, fable: 12, mythos: 12, sonnet: 6, haiku: 2 };

/** A model's family ("opus" for claude-opus-4-5 or opus), or undefined. */
export const familyOf = (model: string | undefined) => /(opus|sonnet|haiku|fable|mythos)/i.exec(model ?? '')?.[1].toLowerCase();

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** One ledger the estimate may read, and what to call it ("this project", "the office's projects"). */
export interface CostSource {
  label: string;
  rows: readonly SpendRow[];
  agents: Readonly<Record<string, AgentInfo>>;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Each worker's spend per day on `family` (subagents and the office's background calls left out). */
function agentDays(src: CostSource, family: string | undefined): number[] {
  const byDay = new Map<string, number>();
  for (const r of src.rows) {
    if (r.unmetered || !r.cost) continue;
    if (src.agents[r.agent]?.kind !== 'worker') continue;
    if (family && familyOf(r.model) !== family) continue;
    const k = `${r.day}|${r.agent}`;
    byDay.set(k, (byDay.get(k) ?? 0) + r.cost);
  }
  return [...byDay.values()].filter((v) => v >= MIN_DAY_USD);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The estimate for a hire on `model` (undefined: the provider's default) and `provider` (undefined or
 * claude are priced; any other isn't), from `sources` in order.
 */
export function estimateHire(model: string | undefined, provider: string | undefined, sources: readonly CostSource[]): HireEstimate {
  if (provider && provider !== 'claude') return { basis: `${provider} isn't priced by the office: its calls are counted, not its cost` };
  const family = familyOf(model);
  const fam = family ? cap(family) : 'any-model';
  for (const src of sources) {
    const days = agentDays(src, family);
    if (days.length < MIN_DAYS) continue;
    const day = round2(median(days));
    return { perDay: day, perHour: round2(day / BUSY_HOURS), basis: `median of ${days.length} ${fam} agent-days on ${src.label}, a busy day taken as ${BUSY_HOURS} hours` };
  }
  const day = DEFAULT_DAY_USD[family ?? 'sonnet'];
  return { perDay: day, perHour: round2(day / BUSY_HOURS), basis: `the office's default rate for ${family ? cap(family) : 'the default model'}; too little history to go on` };
}
