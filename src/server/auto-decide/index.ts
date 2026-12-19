// Team decides, the Project Manager may veto (shared/auto-decide.ts has the rule and the words). The roster files
// an agent's escalation as *team decides* when the floor's level covers it (roster/escalations.ts add, through the
// pure rule, so it is never turned into the Project Manager's decision); this module hears it raised
// (roster/raise-hooks.ts) and gives it its veto window: the project's setting (30 min by default), or none when
// the Project Manager is marked away. The deadline is kept on the escalation in the roster file, so a restart
// keeps it; a look every 15 s answers each one whose window ended with its recommendation, through the normal
// durable escalation answer (roster/escalation-answer.ts), and audits escalation.auto-decided. An Autonomous
// question is sent to whoever covers Management (or the Lead named) first (mode route); when its window ends it
// is closed only if that member answered the raiser (a tell naming ESC-<id>, heard on the chatter bus), else it
// is the Project Manager's again. Veto / change before the deadline makes it the Project Manager's decision again
// (with their answer, when they wrote one); after it, the agent is told to undo or change what it did, durably:
// an answer not yet delivered is replaced, and one for an agent not at work is owed to it. Both audited as
// escalation.auto-decide-vetoed.

import type { Ctx } from '../office/context.js';
import { audit, human, office } from '../audit/index.js';
import { onEscalationRaised } from '../roster/raise-hooks.js';
import { rosterOf, teamFloor } from '../roster/adapter.js';
import { managerRole } from '../roster/coverage.js';
import { owedTarget, sendAsAnswer } from '../roster/dispatch-send.js';
import { answerLineOf } from '../roster/escalation-answer.js';
import { onChatter } from '../chatter/bus.js';
import type { Roster } from '../roster/index.js';
import type { TeamFloor } from '../roster/types.js';
import type { Escalation } from '../../shared/roster/escalation.js';
import { decidedText, teamPending, undoText, type AutoDecideSettings, type TeamDecides } from '../../shared/auto-decide.js';
import { AutoDecideStore } from './settings.js';

/** How often the windows are looked at. */
export const LOOK_MS = 15_000;
/** Who the office's answer is from (an office actor in the audit, roster/escalation-answer.ts). */
export const TEAM_BY = 'The office';

export interface AutoDecideDeps {
  roster: Roster;
  floor(id: string): TeamFloor | undefined;
  floorIds(): string[];
  settings(floorId: string): AutoDecideSettings;
  now(): number;
  /** A look at one floor soon (a window of 0: the Project Manager is away). */
  soon?(floorId: string): void;
}

/** What the member who covers Management is told about a question routed to them. */
export function routeText(e: Escalation): string {
  const details = e.details.trim() ? `\n\n${e.details.trim().slice(0, 3000)}` : '';
  const proposes = e.recommendation?.trim() ? `\n\n${e.by} proposes: ${e.recommendation.trim().slice(0, 500)}` : '';
  return `${e.by} asked a question the team answers at autonomy level ${e.level} (ESC-${e.id}): ${e.title}${details}${proposes}\n\nAnswer ${e.by} directly with \`office-workers tell\`, and put ESC-${e.id} in your answer: the office closes the question only once it sees that, else it goes to the Project Manager when the window ends. Record what you decided in your journal. If it turns out to involve the client, money or credentials, or you can't answer it, escalate it to the Project Manager instead and tell ${e.by}.`;
}

/** What the routed member is told when the Project Manager took the question over. */
export const takenOverText = (e: Escalation, by: string) => `${by} took over ${e.by}'s question (ESC-${e.id}, "${e.title}"): don't answer it; the Project Manager answers ${e.by}.`;

export class AutoDecide {
  /** Escalations being answered right now, so a look or a veto doesn't race the answer. */
  private inflight = new Set<string>();
  constructor(private readonly d: AutoDecideDeps) {}

  /** Just raised: one the team decides gets its window (and a routed question goes to its member). */
  heard(floorId: string, e: Escalation): void {
    const t = e.teamDecides;
    if (!t || !teamPending(e) || t.until !== undefined) return;
    const floor = this.d.floor(floorId);
    if (!floor) return;
    const s = this.d.settings(floorId);
    t.minutes = s.away ? 0 : s.vetoMinutes;
    t.until = this.d.now() + t.minutes * 60_000;
    if (t.mode === 'route' && !this.route(floor, e)) return;
    floor.activity?.(`🤝 ${t.mode === 'route' ? `${e.by}'s question went to ${t.to?.name} first` : `The team decides ${e.by}'s escalation`}${t.minutes ? ` (you can veto it for ${t.minutes} min)` : ' (you are away: at once)'}: ${e.title}`);
    this.d.roster.touch(floor);
    if (!t.minutes) this.d.soon?.(floorId);
  }

  /** Sends a routed question to whoever covers Management; false (and the Project Manager's again) when it can't. */
  private route(floor: TeamFloor, e: Escalation): boolean {
    const d = this.d.roster.data(floor.id);
    // Jeff's second look may have named the Lead whose team it's about (roster/jeff-judgement.ts); else Management.
    const role = e.teamDecides?.to?.role ?? managerRole(d);
    const m = d.members[role];
    const w = m && role !== e.role ? this.d.roster.workerOf(floor, m) : undefined;
    const refused = w ? this.d.roster.delivery.prompt(floor, w, routeText(e)) : role === managerRole(d) ? 'nobody covers Management at work' : `${m?.name ?? 'the Lead'} isn't at work`;
    if (!w || refused) {
      e.fyi = false;
      delete e.teamDecides;
      floor.activity?.(`🚩 ${e.by}'s question couldn't go to the team first (${refused}): it's yours to answer: ${e.title}`);
      this.d.roster.touch(floor);
      return false;
    }
    e.teamDecides!.to = { role, name: m.name };
    return true;
  }

  /** Every floor's look. */
  async tick(): Promise<number> {
    let n = 0;
    for (const id of this.d.floorIds()) n += await this.look(id);
    return n;
  }

  /** One floor's look: each window that ended is decided. How many were. */
  async look(floorId: string): Promise<number> {
    const floor = this.d.floor(floorId);
    if (!floor) return 0;
    const now = this.d.now();
    let n = 0;
    for (const e of [...this.d.roster.data(floorId).escalations]) {
      if (this.inflight.has(e.id)) continue;
      if (await this.unsaved(floorId, e)) e.teamDecides!.state = 'pending';
      if (!teamPending(e)) continue;
      // Filed while this module wasn't listening (a restart in between): its window starts now.
      if (e.teamDecides!.until === undefined) this.heard(floorId, e);
      if (teamPending(e) && e.teamDecides!.until! <= now && (await this.decide(floor, e))) n++;
    }
    return n;
  }

  /**
   * Marked decided (decide saves that before answering) but no answer was ever saved for it: the office stopped in
   * between. It's decided again, so it is never left open with nobody answering it.
   */
  private async unsaved(floorId: string, e: Escalation): Promise<boolean> {
    const t = e.teamDecides;
    if (!t || t.mode !== 'decide' || t.state !== 'decided' || e.status !== 'open') return false;
    const decision = `esc:${e.id}`;
    if (this.d.roster.dispatch.claimed(floorId, decision)) return false;
    await this.d.roster.dispatch.ready(floorId);
    return this.d.roster.dispatch.answers.rev(floorId, decision) === 0;
  }

  /** The window ended without a veto: the agent answered with its recommendation (or a routed one closed). */
  async decide(floor: TeamFloor, e: Escalation): Promise<boolean> {
    const t = e.teamDecides!;
    this.inflight.add(e.id);
    try {
      if (t.mode === 'route') {
        // Closed only once the member answered the raiser; nobody did: the Project Manager's, never closed unanswered.
        if (!t.answered) {
          this.handBack(floor, e, `${t.to?.name ?? 'the team'} didn't answer ${e.by} in the window`);
          this.tellMember(floor, e, TEAM_BY);
          return false;
        }
        if (!this.d.roster.escalations.settle(floor, e.id, `routed to ${t.to?.name ?? 'the team'}, who answered ${e.by}; no veto${t.minutes ? ` in ${t.minutes} min` : ''}`)) return false;
        t.state = 'decided';
        t.decidedAt = this.d.now();
      } else {
        // Someone is answering it right now: theirs (escalation-answer.ts marks it), looked at again next time.
        if (this.d.roster.dispatch.claimed(floor.id, `esc:${e.id}`)) return false;
        // Decided, on disk, before the answer goes: a restart, or a person's answer whose outcome is unclear, never
        // finds it pending again (and the office never answers twice).
        t.state = 'decided';
        t.decidedAt = this.d.now();
        await this.d.roster
          .file(floor.id)
          .flushCritical()
          .catch((err: unknown) => console.error(`agent-office: team decides couldn't save ${e.id} before answering: ${(err as Error).message}`));
        const r = await this.d.roster.escalations.answer(floor, e.id, { verdict: 'approve', raw: decidedText(e, t.minutes), by: TEAM_BY });
        if (!r.ok) {
          // A person took it meanwhile (their answer marked it): nothing more to do.
          if ((t.state as TeamDecides['state']) === 'vetoed') return false;
          t.state = 'pending';
          delete t.decidedAt;
          // Refused for good (gone, a permission block): it's the Project Manager's again. Anything else is tried at the next look.
          if (r.status === 400 && e.status === 'open') this.handBack(floor, e, `the office couldn't answer it: ${r.error}`);
          else console.error(`agent-office: team decides couldn't answer ${e.id} on ${floor.id}: ${r.error}`);
          this.d.roster.touch(floor);
          return false;
        }
      }
      audit.record({
        floor: floor.id,
        actor: office(),
        action: 'escalation.auto-decided',
        target: { kind: 'escalation', id: e.id, label: e.title },
        summary: t.mode === 'route' ? `Closed ${e.by}'s question, answered by ${t.answered?.by ?? t.to?.name ?? 'the team'} (no veto): ${e.title}` : `The team decided, no veto${t.minutes ? ` in ${t.minutes} min` : ' (the Project Manager was away)'}: ${e.by} goes ahead with the recommendation: ${e.title}`,
        details: { mode: t.mode, minutes: t.minutes, level: e.level, trigger: e.trigger, worker: e.workerId, ...(t.to ? { to: t.to.role } : {}), ...(e.recommendation ? { recommendation: e.recommendation.slice(0, 200) } : {}) },
        severity: 'notice',
      });
      floor.activity?.(`🤝 ${t.mode === 'route' ? `${t.answered?.by ?? t.to?.name} answered ${e.by}'s question` : `The team decided: ${e.by} goes ahead with the recommendation`} (no veto): ${e.title}`);
      this.d.roster.touch(floor);
      return true;
    } finally {
      this.inflight.delete(e.id);
    }
  }

  /** The office couldn't answer it, or a routed question went unanswered: the Project Manager's decision after all. */
  private handBack(floor: TeamFloor, e: Escalation, why: string) {
    const t = e.teamDecides!;
    e.fyi = false;
    t.state = 'vetoed';
    t.vetoed = { at: this.d.now(), by: TEAM_BY, after: false, text: why };
    audit.record({ floor: floor.id, actor: office(), action: 'escalation.auto-decide-vetoed', target: { kind: 'escalation', id: e.id, label: e.title }, summary: `Handed back to the Project Manager (${why}): ${e.title}`, details: { after: false, why, mode: t.mode }, severity: 'warning' });
    floor.activity?.(`🚩 ${e.by}'s escalation is yours to answer (${why}): ${e.title}`);
    this.d.roster.touch(floor);
    this.d.roster.jeff.priority.kick(floor);
  }

  /** A routed question that became the Project Manager's: the member it went to is told not to answer it (best effort). */
  private tellMember(floor: TeamFloor, e: Escalation, by: string) {
    const to = e.teamDecides?.mode === 'route' ? e.teamDecides.to : undefined;
    const m = to ? this.d.roster.data(floor.id).members[to.role] : undefined;
    const w = m ? this.d.roster.workerOf(floor, m) : undefined;
    if (w) this.d.roster.delivery.prompt(floor, w, takenOverText(e, by));
  }

  /**
   * One agent told another something (`office-workers tell`, the chatter bus): a routed question's member
   * answering its raiser, naming ESC-<id>, is what lets the office close it when the window ends.
   */
  heardTell(floorId: string, fromId: string, toId: string, text: string): void {
    const floor = this.d.floor(floorId);
    if (!floor) return;
    const fromRole = this.d.roster.roleOf(floor, fromId);
    const toRole = this.d.roster.roleOf(floor, toId);
    let n = 0;
    for (const e of this.d.roster.data(floorId).escalations) {
      const t = e.teamDecides;
      if (!t || t.mode !== 'route' || !teamPending(e) || t.answered || !t.to || fromRole !== t.to.role) continue;
      if (e.workerId !== toId && (!toRole || toRole !== e.role)) continue;
      if (!new RegExp(String.raw`\bESC-${e.id}\b`, 'i').test(text)) continue;
      t.answered = { at: this.d.now(), by: t.to.name };
      floor.activity?.(`🤝 ${t.to.name} answered ${e.by}'s question: ${e.title}`);
      n++;
    }
    if (n) this.d.roster.touch(floor);
  }

  /**
   * The Project Manager's Veto / change. Before the window ended: it's their decision again (answered at once with
   * `text` when they wrote one). After: the agent is told to undo or change what it did (`text`: what instead).
   * The error, or undefined.
   */
  async veto(floor: TeamFloor, id: string, who: { name: string; accountId?: string }, text?: string): Promise<string | undefined> {
    const e = this.d.roster.data(floor.id).escalations.find((x) => x.id === id);
    const t = e?.teamDecides;
    if (!e || !t) return 'That is not a team-decides card';
    if (t.state === 'vetoed') return `Vetoed already by ${t.vetoed?.by ?? 'someone'}`;
    if (this.inflight.has(id)) return 'The team is deciding it right now: try again in a moment';
    const said = text?.trim().slice(0, 4000) || undefined;
    const now = this.d.now();
    if (teamPending(e)) {
      t.state = 'vetoed';
      t.vetoed = { at: now, by: who.name, after: false, ...(said ? { text: said } : {}) };
      e.fyi = false;
      this.audited(floor, e, who, false, said);
      if (t.mode === 'route') this.tellMember(floor, e, who.name);
      this.d.roster.touch(floor);
      this.d.roster.jeff.priority.kick(floor);
      if (!said) return undefined;
      const r = await this.d.roster.escalations.answer(floor, id, { verdict: 'reply', raw: said, by: who.name });
      return r.ok ? undefined : `Vetoed, but your answer wasn't sent: ${r.error}. Answer it on its card.`;
    }
    if (t.state !== 'decided') return `Already answered by ${e.resolution?.by ?? 'someone'}: nothing to veto`;
    const d = this.d.roster.data(floor.id);
    const member = e.role ? d.members[e.role] : undefined;
    const w = floor.worker(e.workerId) ?? (member ? this.d.roster.workerOf(floor, member) : undefined);
    const live = !!w && w.kind === 'agent';
    const undo = undoText(e, who.name, said);
    const owed = e.status === 'resolved' && !!e.resolution && !e.resolution.delivered && !e.resolution.held;
    if (owed || !live) {
      // The go-ahead not delivered yet, or nobody at work to tell: the undo replaces it as the answer owed (typed once
      // it can be, or carried by its next hire), so the agent never gets the go-ahead without it.
      const err = await this.owe(floor, e, w, undo, who.name, live);
      if (err) return err;
    } else {
      const { result, sent } = await sendAsAnswer(this.d.roster, floor, w!, undo, { origin: 'person', by: who.name, wake: true, resume: true }, { decision: `tell:veto-esc-${e.id}`, by: who.name });
      if (!result.ok) return result.error;
      if (!sent || sent.status === 'refused') return `Couldn't tell ${e.by}: ${sent?.status === 'refused' ? sent.why : 'not sent'}`;
    }
    t.state = 'vetoed';
    t.vetoed = { at: now, by: who.name, after: true, ...(said ? { text: said } : {}) };
    this.audited(floor, e, who, true, said);
    this.d.roster.touch(floor);
    return undefined;
  }

  /**
   * The undo as the escalation's answer owed to its agent: a revision of the same decision and a held dispatch,
   * the resolution pointing at them (so Escalations.owedTo or the next hire types it, never the go-ahead it
   * replaces). The error, or undefined.
   */
  private async owe(floor: TeamFloor, e: Escalation, w: { id: string } | undefined, undo: string, by: string, live: boolean): Promise<string | undefined> {
    const roster = this.d.roster;
    const decision = `esc:${e.id}`;
    const why = live ? 'replaces the go-ahead not yet delivered: typed once its turn is over' : 'typed when it is hired back';
    const r = await roster.dispatch.answer(floor.id, {
      decision,
      current: () => ({ rev: roster.dispatch.answers.rev(floor.id, decision) }),
      revision: { kind: 'reply', text: undo, by },
      targets: (rev) => [owedTarget({ workerId: w?.id, name: e.by }, answerLineOf(e, { verdict: 'reply', text: undo, by, answerRev: rev }), why)],
      apply: async (rev, records) => {
        const { held: _h, typed: _t, ...rest } = e.resolution!;
        e.resolution = { ...rest, verdict: 'reply', text: undo, by, at: this.d.now(), delivered: false, answerRev: rev, ...(records[0] ? { dispatchId: records[0].id } : {}) };
        await roster
          .file(floor.id)
          .flushCritical()
          .catch((err: unknown) => console.error(`agent-office: couldn't save the roster after a veto: ${(err as Error).message}`));
      },
    });
    if (!r.ok) return r.error;
    if (!live && e.role) roster.escalations.rehireRole(floor, e.role);
    return undefined;
  }

  private audited(floor: TeamFloor, e: Escalation, who: { name: string; accountId?: string }, after: boolean, text: string | undefined) {
    audit.record({
      floor: floor.id,
      actor: human(who.name, who.accountId),
      action: 'escalation.auto-decide-vetoed',
      target: { kind: 'escalation', id: e.id, label: e.title },
      summary: after ? `Vetoed the team's decision after it went out: ${e.by} is told to undo or change it: ${e.title}` : `Vetoed before the window ended: ${text ? 'answered it' : 'it is the Project Manager’s decision now'}: ${e.title}`,
      details: { after, mode: e.teamDecides?.mode, ...(text ? { text: { length: text.length } } : {}) },
      severity: 'notice',
    });
    floor.activity?.(`✋ ${who.name} vetoed the team's decision on ${e.by}'s escalation${after ? `: ${e.by} is told to undo or change it` : ''}: ${e.title}`);
  }

  /** The Project Manager marked away: the windows still running end now. */
  awayNow(floorId: string): void {
    const floor = this.d.floor(floorId);
    if (!floor) return;
    const now = this.d.now();
    let n = 0;
    for (const e of this.d.roster.data(floorId).escalations) if (teamPending(e) && (e.teamDecides!.until ?? now) > now) ((e.teamDecides!.until = now), n++);
    if (n) {
      this.d.roster.touch(floor);
      this.d.soon?.(floorId);
    }
  }
}

const services = new WeakMap<Ctx, { service: AutoDecide; store: AutoDecideStore }>();

/** The office's team decides (made on first use). */
export function autoDecideOf(ctx: Ctx): { service: AutoDecide; store: AutoDecideStore } {
  let s = services.get(ctx);
  if (!s) {
    const store = new AutoDecideStore(ctx.cfg.dataDir);
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const service: AutoDecide = new AutoDecide({
      roster: rosterOf(ctx),
      floor: (id) => {
        const f = ctx.floors.get(id);
        return f ? teamFloor(ctx, f) : undefined;
      },
      floorIds: () => [...ctx.floors.keys()],
      settings: (id) => store.get(id),
      now: () => Date.now(),
      soon: (id) => {
        clearTimeout(timers.get(id));
        const t = setTimeout(() => (timers.delete(id), void service.look(id)), 1_000);
        t.unref?.();
        timers.set(id, t);
      },
    });
    s = { service, store };
    services.set(ctx, s);
  }
  return s;
}

/** Starts hearing raises and looking at the windows; returns what stops it. */
export function startAutoDecide(ctx: Ctx): () => void {
  const { service } = autoDecideOf(ctx);
  const off = onEscalationRaised((floorId, e) => service.heard(floorId, e));
  // A routed question's member answering its raiser (`office-workers tell`, hooks/office-workers.ts agentTold).
  const offTell = onChatter((ev) => {
    if (ev.t !== 'msg' || ev.draft.kind !== 'relay') return;
    const from = ev.draft.from.workerId;
    const to = 'workerId' in ev.draft.to ? ev.draft.to.workerId : undefined;
    if (from && to) service.heardTell(ev.floor, from, to, ev.draft.text);
  });
  let running = false;
  const look = async () => {
    if (running) return;
    running = true;
    try {
      await service.tick();
    } catch (err) {
      console.error(`agent-office: team decides: ${(err as Error).message}`);
    } finally {
      running = false;
    }
  };
  const tick = setInterval(() => void look(), LOOK_MS);
  tick.unref?.();
  // Windows that ended while the office was off are decided soon after the start.
  const first = setTimeout(() => void look(), 20_000);
  first.unref?.();
  return () => {
    off();
    offTell();
    clearInterval(tick);
    clearTimeout(first);
  };
}
