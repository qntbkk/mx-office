// Office-owned blockers (shared/blockers.ts): what only the Project Manager can fix and that stops every agent the same
// way, kept as ONE record per project and kind (<data>/blockers.json) instead of an escalation from each agent at each
// retry. The kind's own test (`check`, the office's own: for db-login a psql login with the office's credential,
// pg-connection/) is the only thing that closes one: after Re-check now, after a Connections save and on a timer
// (./office.ts), never because someone pressed a button. While one is open an agent's app start is refused at once
// (`refuse`) and its escalations about the same thing join it (`join`); when it clears, every agent it held back or
// that joined is told once (`tell`), and the record goes. Every step is audited as blocker.*.

import path from 'node:path';
import { parseStoreSync } from '../durable/read.js';
import { writeJsonDurableSync } from '../durable/write.js';
import { BLOCKED_ANSWER, BLOCKER_KINDS, BLOCKER_TITLE, CLEARED_NOTE, isBlockerKind, matchesBlocker, type BlockedAgent, type BlockerKind, type BlockerView, type JoinedAsk } from '../../shared/blockers.js';

export type BlockerRecord = BlockerView;

export interface BlockerDeps {
  dataDir: string;
  /** The kind's own test: ok, and the words for what it found (never a secret). */
  check(kind: BlockerKind): Promise<{ ok: boolean; text: string }>;
  /** Tells one agent something (the roster's delivery); false when it couldn't. */
  tell(floor: string, workerId: string, text: string): boolean;
  audit(floor: string, action: string, summary: string, details?: Record<string, unknown>): void;
  now?(): number;
}

/** Who a blocker is about. */
export interface Who {
  id: string;
  name: string;
}

const keyOf = (floor: string, kind: BlockerKind) => `${floor}|${kind}`;

export class Blockers {
  private records = new Map<string, BlockerRecord>();
  /** The test running for a kind, shared by every re-check asked meanwhile. */
  private running = new Map<BlockerKind, Promise<{ ok: boolean; text: string }>>();
  private readonly file: string;

  constructor(private readonly d: BlockerDeps) {
    this.file = path.join(d.dataDir, 'blockers.json');
    this.load();
  }

  private now() {
    return this.d.now?.() ?? Date.now();
  }

  private load() {
    let raw: unknown;
    try {
      raw = parseStoreSync(this.file);
    } catch {
      return;
    }
    for (const r of Array.isArray(raw) ? (raw as BlockerRecord[]) : []) {
      if (r && typeof r.floor === 'string' && isBlockerKind(r.kind) && typeof r.since === 'number') this.records.set(keyOf(r.floor, r.kind), { ...r, blocked: Array.isArray(r.blocked) ? r.blocked : [], joined: Array.isArray(r.joined) ? r.joined : [] });
    }
  }

  private save() {
    try {
      writeJsonDurableSync(this.file, [...this.records.values()]);
    } catch (err) {
      console.error(`agent-office: couldn't save the office's blockers: ${(err as Error).message}`);
    }
  }

  /** The open one of `kind` on `floor`. */
  open(floor: string, kind: BlockerKind): BlockerRecord | undefined {
    return this.records.get(keyOf(floor, kind));
  }

  /** Every open one (the timer re-checks them). */
  all(): readonly BlockerRecord[] {
    return [...this.records.values()];
  }

  /** The project's open ones, for its Needs-you card. */
  view(floor: string): BlockerView[] {
    return [...this.records.values()].filter((r) => r.floor === floor).map((r) => ({ ...r, blocked: [...r.blocked], joined: [...r.joined] }));
  }

  private hold(r: BlockerRecord, who: Who | undefined): boolean {
    if (!who || r.blocked.some((b) => b.id === who.id)) return false;
    r.blocked.push({ id: who.id, name: who.name, at: this.now() } satisfies BlockedAgent);
    return true;
  }

  /**
   * The office found it (the app start's own login test failed): the project's one record of that kind, made or
   * brought up to date with the newest words, and `who` held back until it clears.
   */
  raise(floor: string, kind: BlockerKind, text: string, who?: Who): BlockerRecord {
    const key = keyOf(floor, kind);
    const had = this.records.get(key);
    const r: BlockerRecord = had ?? { floor, kind, title: BLOCKER_TITLE[kind], text, since: this.now(), blocked: [], joined: [] };
    r.text = text.slice(0, 1200);
    const added = this.hold(r, who);
    this.records.set(key, r);
    this.save();
    if (!had) this.d.audit(floor, 'blocker.raised', `${r.title}: one office card for every agent until the office’s own test passes${who ? ` (found by ${who.name}’s app start)` : ''}`, { kind, worker: who?.id });
    else if (added) this.d.audit(floor, 'blocker.blocked', `${who!.name} hit the open blocker: ${r.title}`, { kind, worker: who!.id });
    return r;
  }

  /** An agent's app start while a blocker that stops app starts is open: why it's refused (and the agent held back), else nothing. */
  refuse(floor: string, who: Who): string | undefined {
    const r = this.open(floor, 'db-login');
    if (!r) return undefined;
    if (this.hold(r, who)) {
      this.save();
      this.d.audit(floor, 'blocker.blocked', `${who.name}’s app start refused at once: ${r.title}`, { kind: r.kind, worker: who.id });
    }
    return BLOCKED_ANSWER[r.kind];
  }

  /** An agent's new escalation: joins an open blocker its words match (shared/blockers.ts BLOCKER_RULE) instead of being raised. */
  join(floor: string, who: Who, ask: { title: string; details?: string }): BlockerRecord | undefined {
    const text = `${ask.title}\n${ask.details ?? ''}`;
    const r = BLOCKER_KINDS.map((k) => this.open(floor, k)).find((x): x is BlockerRecord => !!x && matchesBlocker(x.kind, text));
    if (!r) return undefined;
    r.joined.push({ by: who.name, workerId: who.id, title: ask.title.slice(0, 200), at: this.now() } satisfies JoinedAsk);
    if (r.joined.length > 50) r.joined.splice(0, r.joined.length - 50);
    this.hold(r, who);
    this.save();
    this.d.audit(floor, 'blocker.joined', `${who.name}’s escalation joined the office’s card instead of a new one: ${ask.title.slice(0, 120)}`, { kind: r.kind, worker: who.id });
    return r;
  }

  /**
   * The office tests it itself (Re-check now, a Connections save, the timer): every open one of `kind` (on `floor`
   * only, when said) gets the result; those whose test passed close, and their agents are told once. One test per
   * kind at a time: a re-check asked while one runs gets that one's answer. Returns what closed.
   */
  async recheck(o: { floor?: string; kind?: BlockerKind; why: string }): Promise<{ cleared: BlockerView[]; open: BlockerView[] }> {
    const kinds = [...new Set([...this.records.values()].filter((r) => (!o.floor || r.floor === o.floor) && (!o.kind || r.kind === o.kind)).map((r) => r.kind))];
    const cleared: BlockerView[] = [];
    for (const kind of kinds) {
      let run = this.running.get(kind);
      if (!run) {
        run = this.d.check(kind).catch((err: Error) => ({ ok: false, text: `the office’s test couldn’t run: ${err.message}` }));
        this.running.set(kind, run);
        void run.finally(() => this.running.delete(kind));
      }
      const got = await run;
      const at = this.now();
      for (const r of [...this.records.values()].filter((x) => x.kind === kind && (!o.floor || x.floor === o.floor))) {
        r.lastCheck = { at, ok: got.ok, text: got.text.slice(0, 600) };
        if (got.ok) cleared.push(this.clear(r, o.why));
        else this.d.audit(r.floor, 'blocker.checked', `${r.title}: still failing after ${o.why}`, { kind, ok: false });
      }
    }
    this.save();
    return { cleared, open: o.floor ? this.view(o.floor) : [...this.records.values()] };
  }

  /** Its test passed: the record goes, and each agent it held back or that joined it is told once. */
  private clear(r: BlockerRecord, why: string): BlockerView {
    this.records.delete(keyOf(r.floor, r.kind));
    const told: string[] = [];
    const ids = new Map<string, string>();
    for (const b of r.blocked) ids.set(b.id, b.name);
    for (const j of r.joined) if (!ids.has(j.workerId)) ids.set(j.workerId, j.by);
    for (const [id, name] of ids) {
      try {
        if (this.d.tell(r.floor, id, CLEARED_NOTE[r.kind])) told.push(name);
      } catch {
        // One agent that can't be told doesn't keep the others from hearing it.
      }
    }
    this.d.audit(r.floor, 'blocker.cleared', `${r.title}: fixed, the office’s own test passed after ${why}${told.length ? `; told ${told.join(', ')}` : ''}`, { kind: r.kind, told });
    return r;
  }
}
