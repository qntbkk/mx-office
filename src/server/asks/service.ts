// The surfaced asks' service ("nothing waits on the PM unseen", 2026-10-13): every few minutes, and soon
// after a bench, a pause or a turn ends, one look per floor at where the team's words are (sources.ts:
// the floor's folder, the agents' worktrees, the local branch heads; off the event loop). AWAITING-PM
// items become escalations (awaiting.ts); the rest (work not on main, assumptions without consent, gate
// advisories, what's ready for review: detect.ts) is a cached view Needs you reads through GET /api/asks.
// Its buttons come here: a message to whoever covers Management through the team's own tell (after their
// turn), or "seen", which hides an item until it changes. An item asked about (Ask the lead, Discuss)
// remembers it until it changes: pressed again, nothing more is sent (live, Dec 2026: one card pressed nine
// times in twelve seconds gave the lead nine tasks), and after a day it offers Ask again. Never a write to
// the repo, never a fetch, never a GitHub call.

import { createHash } from 'node:crypto';
import { loadJson } from '../durable/read.js';
import { writeTextDurable } from '../durable/write.js';
import path from 'node:path';
import type { AuditInput } from '../../shared/audit.js';
import { ASK_AGAIN_MS, ASKING_ACTS, askedWords, type AskAct, type AskAsked, type AskItem, type AsksView, type BranchStandup } from '../../shared/asks.js';
import type { Escalation, EscalationAsk } from '../../shared/roster/escalation.js';
import type { RoleId, TeamId } from '../../shared/roster/roles.js';
import { journalPath, ROLES } from '../../shared/roster/roles.js';
import { awaitingAsk, awaitingKey, newestWaits, planAwaiting } from './awaiting.js';
import { anyFailed, placesOf, readEverywhere, type AskPerson, type Read } from './sources.js';
import { actMessage, detectAsks, DETECT_FILES, type DetectInput } from './detect.js';
import { runAsksReaders } from './readers.js';

/** How often each floor is looked at. */
export const LOOK_MS = 5 * 60_000;
/** A look asked for soon (a bench, a pause, a turn's end) waits this long, so a burst is one look. */
export const SOON_MS = 20_000;
/** And comes no sooner than this after the floor's last look: turns end every minute on a busy team. */
export const SOON_GAP_MS = 2 * 60_000;

export interface AsksFloor {
  id: string;
  name: string;
  dir: string;
  /** Its workers with their worktrees, and the team members (for their names and roles). */
  people(): AskPerson[];
}

export interface AsksDeps {
  dataDir: string;
  floors(): Iterable<AsksFloor>;
  now(): number;
  /** The member who writes `team`'s journal on the floor (its own Lead, or whoever covers it), when there's a team. */
  writerOf(floor: AsksFloor, team: TeamId): { role: RoleId; name: string } | undefined;
  escalations(floor: AsksFloor): readonly Escalation[];
  /** Files one on the member's behalf (never FYI), marked as from an AWAITING-PM item. */
  raise(floor: AsksFloor, role: RoleId, ask: EscalationAsk, key: string): void;
  /** An item the role reworded: escalation `id` continues with the new words and key (its line back, its id kept). */
  continueAsk(floor: AsksFloor, id: string, ask: EscalationAsk, key: string): void;
  /** Pairs of escalations the person separated (decision cards' Separate): continuity never joins them. */
  apart?(floor: AsksFloor): Promise<(a: string, b: string) => boolean>;
  /** Its AWAITING-PM line is gone (`what` says so), or back (undefined): never settled by itself. */
  markGone(floor: AsksFloor, id: string, what: string | undefined): void;
  /** What the rest of the detectors read of main and the floor (detect.ts). */
  detectInput(floor: AsksFloor, reads: readonly Read[]): Promise<Omit<DetectInput, 'reads' | 'now'>>;
  /** Whoever covers Management, and the team's tell to them as the Project Manager (an error, or undefined once sent or held). */
  lead(floor: AsksFloor): { name: string } | undefined;
  tell(floor: AsksFloor, text: string, by: string, owner?: string): string | undefined | Promise<string | undefined>;
  record(e: AuditInput): void;
  /** An item marked seen, for the feature that made it (the review gate's Acknowledge all): what to tell the person, if anything. */
  seen?(floor: AsksFloor, it: AskItem, by: string): Promise<string | undefined>;
}

interface FloorState {
  items: AskItem[];
  standup?: BranchStandup;
  at?: number;
  /** Items marked seen: id → when. */
  seen: Record<string, number>;
  /** Items asked about: id → who was asked, when, and the item's words then (a change is a new question). */
  asked: Record<string, Asked>;
  /** When the last look couldn't read the team's files: the items are kept from the look before. */
  unreadAt?: number;
}

type Asked = Omit<AskAsked, 'again'> & { sig: string };

/** What an item says: the same id with other words or lines has changed, so it may be asked about again. */
const sigOf = (it: Pick<AskItem, 'text' | 'lines'>) => createHash('sha1').update([it.text, ...(it.lines ?? [])].join('\n')).digest('hex').slice(0, 16);

/** What the toast says once a button sent its message, naming the lead. */
const SAID: Partial<Record<AskAct, (lead: string) => string>> = {
  'docs-pr': (l) => `Asked ${l} to open a docs PR, after their turn`,
  agree: (l) => `Your consent goes to ${l}, after their turn`,
  discuss: (l) => `Asked ${l} to raise it with you, after their turn`,
  'ask-lead': (l) => `Asked ${l} about it, after their turn`,
};

/** What a button did: the error, or what to tell the person. */
export interface AskActed {
  error?: string;
  said?: string;
}

const ACTOR = { kind: 'office' as const, name: 'Surfaced asks' };

export class AsksService {
  private state = new Map<string, Promise<FloorState>>();
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;
  private soonTimers = new Map<string, NodeJS.Timeout>();
  private stopped = false;
  private looking = new Set<string>();
  private lastLook = new Map<string, number>();

  constructor(private readonly deps: AsksDeps) {}

  start() {
    this.stopped = false;
    const first = (this.first = setTimeout(() => void this.lookAll(), 45_000));
    first.unref?.();
    this.timer = setInterval(() => void this.lookAll(), LOOK_MS);
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.first);
    clearInterval(this.timer);
    for (const t of this.soonTimers.values()) clearTimeout(t);
    this.soonTimers.clear();
  }

  private file(floorId: string) {
    return path.join(this.deps.dataDir, 'asks', `${floorId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
  }

  /** The floor's state: what was seen read from disk the first time (asynchronously). */
  private stateOf(floorId: string): Promise<FloorState> {
    let p = this.state.get(floorId);
    if (!p) {
      p = loadJson(
        this.file(floorId),
        (v) => {
          const o = v as { seen?: Record<string, number>; asked?: Record<string, Asked> } | undefined;
          return { items: [], seen: o?.seen ?? {}, asked: o?.asked ?? {} };
        },
        () => this.state.delete(floorId),
      );
      this.state.set(floorId, p);
    }
    return p;
  }

  private async save(floorId: string, s: FloorState) {
    if (this.stopped) return;
    const f = this.file(floorId);
    try {
      await writeTextDurable(f, JSON.stringify({ seen: s.seen, asked: s.asked }));
    } catch (err) {
      console.error(`agent-office: asks: couldn't save ${floorId}: ${(err as Error).message}`);
    }
  }

  /** A look at `floorId` soon: after a bench, a pause or a turn's end (a burst is one look). */
  soon(floorId: string, why = 'soon after the turn') {
    if (this.stopped) return;
    clearTimeout(this.soonTimers.get(floorId));
    const wait = Math.max(SOON_MS, (this.lastLook.get(floorId) ?? 0) + SOON_GAP_MS - this.deps.now());
    const t = setTimeout(() => {
      this.soonTimers.delete(floorId);
      const f = [...this.deps.floors()].find((x) => x.id === floorId);
      if (f) void this.look(f, why).catch((err: unknown) => console.error(`agent-office: asks: couldn't look at ${floorId}: ${(err as Error)?.message ?? err}`));
    }, wait);
    t.unref?.();
    this.soonTimers.set(floorId, t);
  }

  /** Every floor, one after another; never throws. */
  async lookAll(): Promise<void> {
    if (this.stopped) return;
    for (const f of this.deps.floors()) {
      try {
        await this.look(f, 'in its regular look');
      } catch (err) {
        console.error(`agent-office: asks: couldn't look at ${f.id}: ${(err as Error).message}`);
      }
    }
  }

  /** One look at a floor: escalate and settle AWAITING-PM items, and work out the rest of the view. Never overlaps itself per floor. */
  async look(floor: AsksFloor, why: string): Promise<void> {
    if (this.stopped || this.looking.has(floor.id)) return;
    this.looking.add(floor.id);
    this.lastLook.set(floor.id, this.deps.now());
    try {
      const people = floor.people();
      const places = await placesOf(floor.dir, people);
      const journals = [...new Set(ROLES.map((r) => journalPath(r.team)))];
      const reads = await readEverywhere(floor.dir, places, [...journals, ...DETECT_FILES]);
      this.awaiting(floor, reads, why, (await this.deps.apart?.(floor).catch(() => undefined)) ?? (() => false));
      // The features that read the same words (readers.ts: Recorded as given's citations), on this look's reads.
      await runAsksReaders(floor, reads);
      const s = await this.stateOf(floor.id);
      const now = this.deps.now();
      // A failed read keeps what the last look found, marked as not re-read (nothing settles on a failed read).
      if (anyFailed(reads, DETECT_FILES)) {
        s.unreadAt = now;
        s.at = now;
        return;
      }
      delete s.unreadAt;
      const found = detectAsks({ ...(await this.deps.detectInput(floor, reads)), reads, now });
      s.items = found.items;
      s.standup = found.standup;
      s.at = now;
      // What was marked seen is forgotten once its item is gone (a new set of artifacts is a new id).
      const ids = new Set(found.items.map((i) => i.id));
      for (const id of Object.keys(s.seen)) if (!ids.has(id)) delete s.seen[id];
      // And what was asked, once the item is gone or says something else.
      const sigs = new Map(found.items.map((i) => [i.id, sigOf(i)]));
      for (const [id, a] of Object.entries(s.asked)) if (sigs.get(id) !== a.sig) delete s.asked[id];
      await this.save(floor.id, s);
    } finally {
      this.looking.delete(floor.id);
    }
  }

  private awaiting(floor: AsksFloor, reads: readonly Read[], why: string, apart: (a: string, b: string) => boolean) {
    const waits = newestWaits(reads);
    const writer = (team: TeamId) => this.deps.writerOf(floor, team);
    const plan = planAwaiting(waits, (team) => writer(team)?.role, this.deps.escalations(floor), reads, apart);
    for (const r of plan.raise) {
      const name = writer(r.waits.team)?.name ?? r.role;
      this.deps.raise(floor, r.role, awaitingAsk(name, r.item, r.waits, why), awaitingKey(r.role, r.item));
    }
    for (const u of plan.update) {
      const name = writer(u.waits.team)?.name ?? u.role;
      this.deps.continueAsk(floor, u.escalation.id, awaitingAsk(name, u.item, u.waits, why), awaitingKey(u.role, u.item));
    }
    for (const e of plan.gone) this.deps.markGone(floor, e.id, `The AWAITING-PM line is gone from ${e.by}'s newest entry`);
    for (const e of plan.back) this.deps.markGone(floor, e.id, undefined);
  }

  /** Whom an item was asked about, while it is unchanged (`again` once a day has passed). */
  private askedOf(s: FloorState, it: AskItem): AskAsked | undefined {
    const a = s.asked[it.id];
    if (!a || a.sig !== sigOf(it)) return undefined;
    return { act: a.act, lead: a.lead, by: a.by, at: a.at, ...(this.deps.now() - a.at >= ASK_AGAIN_MS ? { again: true as const } : {}) };
  }

  /** What Needs you shows: the items not marked seen, each with whom it was asked about. */
  async view(floor: AsksFloor, admin: boolean): Promise<AsksView> {
    const s = await this.stateOf(floor.id);
    const items = s.items
      .filter((i) => !s.seen[i.id])
      .map((i) => {
        const asked = this.askedOf(s, i);
        return asked ? { ...i, asked } : i;
      });
    return { floor: floor.id, items, ...(s.standup ? { standup: s.standup } : {}), ...(s.at ? { at: s.at } : {}), ...(s.unreadAt ? { unreadAt: s.unreadAt } : {}), admin };
  }

  /** The newest standup's "Blocked on you" off the lead's branch, labelled, for the standup page. */
  async blockedLines(floor: AsksFloor): Promise<string[]> {
    const s = await this.stateOf(floor.id);
    return s.standup ? s.standup.blocked.map((b) => `${b} (from ${s.standup!.who}'s branch, not on main yet)`) : [];
  }

  /** A button on an item: the error, or undefined when it's done. */
  async act(floor: AsksFloor, id: string, act: AskAct, o: { by: string; owner?: string }): Promise<string | undefined> {
    return (await this.press(floor, id, act, o)).error;
  }

  /** A button on an item: the error, or what to tell the person (whom it was sent to, or that they were asked already). */
  async press(floor: AsksFloor, id: string, act: AskAct, o: { by: string; owner?: string }): Promise<AskActed> {
    const s = await this.stateOf(floor.id);
    const it = s.items.find((i) => i.id === id);
    if (!it) return { error: 'That item is no longer there' };
    if (!it.acts.some((a) => a.act === act)) return { error: `"${act}" isn't an action of this item` };
    const base = { floor: floor.id, actor: { kind: 'human' as const, name: o.by, ...(o.owner ? { id: o.owner } : {}) }, target: { kind: 'ask', id, label: it.text.slice(0, 80) } };
    if (act === 'seen' || act === 'documents') {
      if (act !== 'seen') return {};
      s.seen[id] = this.deps.now();
      const said = await this.deps.seen?.(floor, it, o.by).catch(() => undefined);
      this.deps.record({ ...base, action: 'asks.seen', summary: `Marked as seen: ${it.text}`, ...(said ? { details: { said } } : {}) });
      await this.save(floor.id, s);
      return { said: said ?? 'Hidden until it changes' };
    }
    // Asked already and unchanged: nothing more goes to the lead (until a day has passed).
    const before = this.askedOf(s, it);
    if (before && before.act === act && !before.again) return { said: askedWords(before, true) };
    const msg = actMessage(act, it, o.by, this.deps.now());
    if (!msg) return { error: 'Nothing to send' };
    const lead = this.deps.lead(floor);
    if (!lead) return { error: 'This project has no team lead to ask' };
    // Kept before the tell, so a second press while it is being sent finds it.
    const asking = ASKING_ACTS.includes(act);
    const was = s.asked[id];
    if (asking) s.asked[id] = { act, lead: lead.name, by: o.by, at: this.deps.now(), sig: sigOf(it) };
    const err = await this.deps.tell(floor, msg, o.by, o.owner);
    if (err) {
      if (asking && was) s.asked[id] = was;
      else if (asking) delete s.asked[id];
      return { error: err };
    }
    this.deps.record({ ...base, action: `asks.${act}`, summary: `Asked ${lead.name} (after their turn): ${it.text}`, details: { act, lead: lead.name, ...(before ? { again: true } : {}) } });
    if (act === 'agree' || act === 'docs-pr') s.seen[id] = this.deps.now();
    await this.save(floor.id, s);
    const said = SAID[act]?.(lead.name);
    return said ? { said } : {};
  }
}

export { ACTOR as ASKS_ACTOR };
