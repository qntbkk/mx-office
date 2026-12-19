// Team decides, the Project Manager may veto (shared/auto-decide.ts, server/auto-decide/): at a level whose
// TEAM_DECIDES list covers an agent's escalation with a recommendation, it is filed as FYI (never flipped to a
// decision for having options), gets a veto window (30 min by default, at once when the Project Manager is
// away), and when the window ends the office answers the agent with its recommendation through the durable
// escalation answer, audited as escalation.auto-decided. A veto before the deadline makes it the Project
// Manager's decision; after it, the agent is told to undo or change it. The deadline is on the roster file, so
// a restart keeps it. Never for a critical trigger, money, the client, credentials, a sign-off, the Project
// Manager's own instructions or a hands-on action only a person can take. The fixtures are modelled on a real
// Autonomous floor's 44 escalations, in neutral words. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WorkerInfo } from '../src/shared/protocol.js';
import type { AuditInput } from '../src/shared/audit.js';
import type { Escalation, EscalationAsk } from '../src/shared/roster/escalation.js';
import type { RosterView } from '../src/shared/roster/types.js';
import type { AutonomyLevel } from '../src/shared/roster/autonomy.js';
import { reviewBrief, TEAM_DECIDES } from '../src/shared/roster/autonomy.js';
import { cleanAutoDecide, defaultAutoDecide, leftWords, pmKeeps, teamDecidesMode, type AutoDecideSettings } from '../src/shared/auto-decide.js';
import { collectDecisions } from '../src/shared/needsyou.js';
import { cardActs, cardCounts, escalationKind } from '../src/shared/decisions/words.js';
import { Roster } from '../src/server/roster/index.js';
import type { TeamFloor } from '../src/server/roster/types.js';
import { useAudit } from '../src/server/audit/index.js';
import { escalateNote } from '../src/server/hooks/office-escalate.js';
import { AutoDecide, TEAM_BY } from '../src/server/auto-decide/index.js';
import { AutoDecideStore } from '../src/server/auto-decide/settings.js';
import { teamActionOf } from '../src/server/hands-on/index.js';

const events: AuditInput[] = [];
useAudit({ append: (e: AuditInput) => (events.push(e), { ...e, id: String(events.length), at: Date.now(), prev: '', hash: '' }) } as never);

class FakeFloor implements TeamFloor {
  id = `f${Math.random().toString(36).slice(2, 8)}`;
  name = 'test';
  dir = mkdtempSync(path.join(os.tmpdir(), 'ad-floor-'));
  map = new Map<string, WorkerInfo>();
  prompts: { id: string; text: string }[] = [];
  workers = () => [...this.map.values()];
  worker = (id: string) => this.map.get(id);
  hire = async () => 'no';
  stop = async () => {};
  prompt = (id: string, text: string) => void this.prompts.push({ id, text });
  wake = () => undefined;
  rename = () => {};
  cwdOf = () => this.dir;
  openPulls = () => [];
  toast = () => {};
  changed = () => {};
  activity = () => {};
  judged = () => {};
}

const MIN = 60_000;

function setup(level: AutonomyLevel = 4, o: { dataDir?: string; floor?: FakeFloor; settings?: Partial<AutoDecideSettings> } = {}) {
  let now = Date.UTC(2026, 11, 18, 15, 0);
  const floor = o.floor ?? new FakeFloor();
  const dataDir = o.dataDir ?? mkdtempSync(path.join(os.tmpdir(), 'ad-data-'));
  const roster = new Roster({ dataDir, floors: () => [floor], makeIssue: async () => ({ number: 7 }), analysis: () => '', now: () => now }, 0);
  roster.data(floor.id).settings.autonomy = level;
  const designer = { id: 'w1', kind: 'agent', name: 'Dana', status: 'idle', viewers: [] } as unknown as WorkerInfo;
  const coordinator = { id: 'w2', kind: 'agent', name: 'Pia', status: 'idle', viewers: [] } as unknown as WorkerInfo;
  floor.map.set(designer.id, designer);
  floor.map.set(coordinator.id, coordinator);
  const d = roster.data(floor.id);
  Object.assign(d.members['lead-designer'], { phase: 'active', workerId: designer.id, name: 'Dana' });
  Object.assign(d.members.pm, { phase: 'active', workerId: coordinator.id, name: 'Pia' });
  const settings = { ...defaultAutoDecide(), ...o.settings };
  const soon: string[] = [];
  const service = new AutoDecide({ roster, floor: (id) => (id === floor.id ? floor : undefined), floorIds: () => [floor.id], settings: () => settings, now: () => now, soon: (id) => void soon.push(id) });
  // The office's raise hook (startAutoDecide), without the clocks.
  const raise = async (w: WorkerInfo, ask: EscalationAsk) => {
    const r = await roster.escalations.raiseOrJoinJudged(floor, w, ask);
    service.heard(floor.id, r.escalation);
    return r.escalation;
  };
  const view = () => ({ floor: floor.id, admin: true, escalations: roster.escalations.view(floor), approvals: [], members: [], settings: {} }) as unknown as RosterView;
  return { floor, roster, service, designer, coordinator, raise, view, settings, soon, dataDir, advance: (ms: number) => (now += ms), now: () => now };
}

const ask = (title: string, o: Partial<EscalationAsk> = {}): EscalationAsk => ({ urgency: 'important', title, details: `About ${title}.`, options: [], ...o });
/** A plan escalation with options and a recommendation, the shape the Playbook asked for. */
const planAsk = (title = '8-hour limit: the full migration will not fit; choose what the 8 hours deliver') => ask(title, { trigger: 'plan', urgency: 'urgent', options: ['a) Keep the full scope', 'b) Deliver stages 0 to 3 only'], recommendation: 'b) Deliver stages 0 to 3 only' });

// ---- The rule -----------------------------------------------------------------------------------

test('the level table: nothing at Directive or Guided, a smaller set at Delegated, more at Autonomous', () => {
  assert.deepEqual(TEAM_DECIDES[1], []);
  assert.deepEqual(TEAM_DECIDES[2], []);
  for (const t of TEAM_DECIDES[3]) assert.ok(TEAM_DECIDES[4].includes(t), `${t} at 3 is at 4 too`);
  assert.ok(TEAM_DECIDES[4].length > TEAM_DECIDES[3].length);
  for (const t of ['security', 'data-loss', 'client-milestone', 'budget-overrun', 'blocked-no-path', 'budget-risk'] as const) for (const l of [3, 4] as const) assert.equal(TEAM_DECIDES[l].includes(t), false, `${t} at ${l}`);
});

test('team decides at Autonomous: a plan, sequencing, a go-ahead to resume, blocked with a recommendation, a team-allowed hands-on ask', () => {
  const rec = { recommendation: 'Option A' };
  assert.equal(teamDecidesMode(4, planAsk()), 'decide');
  assert.equal(teamDecidesMode(4, ask('Stage 3 was never reviewed but Stage 5 builds on it: pause, or finish Stage 3 now?', { trigger: 'architecture', options: ['A: pause', 'B: in parallel'], ...rec })), 'decide');
  assert.equal(teamDecidesMode(4, ask('Go-ahead to resume Stage 5 after the recheck', { trigger: 'plan', ...rec })), 'decide');
  assert.equal(teamDecidesMode(4, ask('Blocked on the mapping order: do the orders first', { trigger: 'blocked', ...rec })), 'decide');
  // A merge goes through the office's merge path (it checks the recorded review): a timer never answers one.
  assert.equal(teamDecidesMode(4, ask('Merge the Stage 0 branch into main after the Lead review', { trigger: 'needs-human', ...rec })), undefined);
  assert.match(pmKeeps(4, ask('Merge PR #51', { trigger: 'needs-human', ...rec }))!, /merge path/);
  assert.equal(teamDecidesMode(4, ask('Install headless Chromium for wireframe screenshots', { trigger: 'needs-human', urgency: 'info', ...rec })), 'decide');
  assert.equal(teamDecidesMode(4, ask('Add the PostgreSQL bin folder to the user PATH?', { trigger: 'needs-human', ...rec })), 'decide');
  assert.equal(teamDecidesMode(4, ask('Use the shared date helper for the import screens', { ...rec })), 'decide', 'no trigger');
});

test('the Project Manager keeps critical, money, client, credentials, a sign-off, their own instructions and person-only actions, at every level', () => {
  const rec = { recommendation: 'Option A', options: ['Option A', 'Option B'] };
  const kept: [string, Partial<EscalationAsk>][] = [
    ['Spend spike in an hour: cap the parallel agents', { trigger: 'budget-risk' }],
    ['Possible injection in the search page', { trigger: 'security' }],
    ['Dropping the staging table loses rows', { trigger: 'data-loss' }],
    ['Anything at all', { urgency: 'critical', trigger: 'plan' }],
    ['Three assumed positions to agree with the client', { trigger: 'question' }],
    ['The office needs the local database superuser password', { trigger: 'needs-human' }],
    ['May I create a user-scope config file with the database password in it?', { trigger: 'needs-human' }],
    ['Sign in again with gh auth login', { trigger: 'needs-human' }],
    ['Two instructions conflict: the 4 to 6 week estimate vs the 12-hour limit', { trigger: 'plan' }],
    ['Auto mode blocked my plan message to the developer: approve it?', { trigger: 'blocked' }],
    ['Sign off Stage 2 so design can start', { trigger: 'plan' }],
    ['Restart Agent Office so it reads the new PATH', { trigger: 'needs-human' }],
    ['Quit Agent Office completely and start it again', { trigger: 'needs-human' }],
    ['Raise the budget to $40 a day', { trigger: 'plan' }],
  ];
  for (const level of [1, 2, 3, 4] as const)
    for (const [title, o] of kept) assert.equal(teamDecidesMode(level, ask(title, { ...rec, ...o })), undefined, `level ${level}: ${title}`);
  assert.equal(pmKeeps(4, ask('Raise the budget to $40 a day', rec)), 'only the Project Manager can spend money: raise the budget or the cost cap, buy a licence, a subscription or credits at this level');
  assert.match(pmKeeps(4, ask('Two instructions conflict: which stands?', rec))!, /own instructions/);
});

test('without a recommendation it stays the Project Manager’s, except an Autonomous question that can go to Management first', () => {
  assert.equal(teamDecidesMode(4, ask('Which page should I wireframe first?', { trigger: 'plan' })), undefined);
  assert.equal(teamDecidesMode(4, ask('Which page should I wireframe first?', { trigger: 'question' }), { routeTo: true }), 'route');
  assert.equal(teamDecidesMode(4, ask('Which page should I wireframe first?', { trigger: 'question' }), { routeTo: false }), undefined, 'the raiser covers Management');
  assert.equal(teamDecidesMode(3, ask('Which page should I wireframe first?', { trigger: 'question' }), { routeTo: true }), undefined);
  assert.equal(teamDecidesMode(4, ask('Should we tell the client about the delay?', { trigger: 'question' }), { routeTo: true }), undefined);
});

test('Delegated decides less: merge waits for level 4, restarting its own preview is the team’s from 3', () => {
  const rec = { recommendation: 'Do it' };
  assert.equal(teamDecidesMode(3, planAsk()), 'decide');
  assert.equal(teamDecidesMode(3, ask('Blocked on the mapping order', { trigger: 'blocked', ...rec })), undefined);
  assert.equal(teamDecidesMode(3, ask('Merge PR #12 after the Lead review', { trigger: 'needs-human', ...rec })), undefined);
  assert.equal(teamDecidesMode(3, ask('Restart my preview to pick up the theme', { trigger: 'needs-human', ...rec })), 'decide');
  assert.equal(teamDecidesMode(2, planAsk()), undefined);
  assert.equal(teamDecidesMode(1, planAsk()), undefined);
});

test('the Playbook says what the team decides at Delegated and Autonomous, and nothing of it below', () => {
  assert.match(reviewBrief(4, 'J.md'), /\*\*Team decides\*\* at this level: `plan`/);
  assert.match(reviewBrief(4, 'J.md'), /A `question` goes to whoever covers Management \(or the Lead it is about\) first, with or without your recommendation/);
  assert.match(reviewBrief(3, 'J.md'), /\*\*Team decides\*\*/);
  assert.doesNotMatch(reviewBrief(3, 'J.md'), /covers Management first/);
  assert.doesNotMatch(reviewBrief(2, 'J.md'), /Team decides/);
  assert.doesNotMatch(reviewBrief(1, 'J.md'), /Team decides/);
  // Budget risk is the Project Manager's at Autonomous too.
  assert.match(reviewBrief(4, 'J.md'), /a budget risk or overrun/);
});

test('settings read from disk: bad values are the defaults, minutes are clamped', () => {
  assert.deepEqual(cleanAutoDecide(undefined), { vetoMinutes: 30, away: false });
  assert.deepEqual(cleanAutoDecide({ vetoMinutes: 0, away: 'yes' }), { vetoMinutes: 1, away: false });
  assert.equal(cleanAutoDecide({ vetoMinutes: 99_999 }).vetoMinutes, 24 * 60);
  assert.equal(leftWords(undefined, 0), 'starting');
  assert.equal(leftWords(12 * MIN, 0), '12 min left');
  assert.equal(leftWords(30_000, 0), 'less than a minute left');
  assert.equal(leftWords(0, 1), 'deciding now');
});

// ---- Filed, decided, vetoed ---------------------------------------------------------------------

test('filed as team decides: FYI with a window, not flipped to a decision for its options, a Veto card and the agent told', async () => {
  const t = setup(4);
  const before = events.length;
  const e = await t.raise(t.designer, planAsk());
  assert.equal(e.fyi, true);
  assert.equal(e.fyiCorrected, undefined);
  assert.equal(events.slice(before).some((x) => x.action === 'escalation.fyi-corrected'), false, 'no FYI→decision flip');
  assert.deepEqual({ ...e.teamDecides }, { mode: 'decide', state: 'pending', minutes: 30, until: t.now() + 30 * MIN });
  assert.equal(events.slice(before).find((x) => x.action === 'escalation.raise')?.details?.teamDecides, 'decide');
  assert.match(escalateNote(e, false, 'Dana'), /^Filed as "team decides" at autonomy level 4: .* in 30 min with your recommendation \("b\) Deliver stages 0 to 3 only"\)/);
  assert.deepEqual(escalationKind(e), { kind: 'fyi', filedAsFyi: false });
  const { cards } = collectDecisions({ floor: t.floor.id, workers: [], pulls: [], floors: [], now: t.now(), roster: t.view() });
  const c = cards.find((x) => x.escalation === e.id)!;
  assert.equal(c.kind, 'fyi');
  assert.equal(c.teamDecides?.until, e.teamDecides!.until);
  assert.deepEqual(cardActs(c), ['veto']);
  assert.equal(cardCounts([c]).fyis, 1, "doesn't wait on you");
  assert.match(c.after, /When the window ends, Dana is told to go ahead/);
  // An ask for the action isn't a report of one taken (hands-on audit).
  assert.equal(teamActionOf({ ...e, title: 'Merge PR #3 after the Lead review' }), undefined);
});

test('a critical trigger with a recommendation is still the Project Manager’s decision', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, ask('Upload page accepts any file type', { trigger: 'security', options: ['Block it now', 'Later'], recommendation: 'Block it now' }));
  assert.equal(e.fyi, false);
  assert.equal(e.teamDecides, undefined);
  const money = await t.raise(t.designer, ask('Spend spike: cap the parallel agents', { trigger: 'budget-risk', options: ['Cap', 'Keep'], recommendation: 'Cap' }));
  assert.equal(money.fyi, false, 'budget risk alerts at Autonomous');
  assert.equal(money.teamDecides, undefined);
});

test('below its level an escalation with options is a decision as before (Guided)', async () => {
  const t = setup(2);
  const e = await t.raise(t.designer, planAsk());
  assert.equal(e.teamDecides, undefined);
  assert.equal(e.fyi, false);
});

test('when the window ends without a veto, the office answers with the recommendation, audited as escalation.auto-decided', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  t.advance(29 * MIN);
  assert.equal(await t.service.tick(), 0, 'still in its window');
  assert.equal(e.status, 'open');
  t.advance(2 * MIN);
  const before = events.length;
  assert.equal(await t.service.tick(), 1);
  assert.equal(e.status, 'resolved');
  assert.equal(e.resolution?.verdict, 'approve');
  assert.equal(e.resolution?.by, TEAM_BY);
  assert.match(e.resolution!.text, /^Team decides \(autonomy level 4\): no veto from the Project Manager in 30 min, so go ahead with your recommendation: b\) Deliver stages 0 to 3 only\./);
  assert.ok(e.resolution?.answerRev, 'a durable answer revision');
  assert.equal(e.teamDecides?.state, 'decided');
  const row = events.slice(before).find((x) => x.action === 'escalation.auto-decided');
  assert.ok(row);
  assert.equal(row!.target?.id, e.id);
  assert.equal(row!.actor.kind, 'office');
  assert.ok(t.floor.prompts.some((p) => p.id === t.designer.id && p.text.includes('go ahead with your recommendation')), 'typed to the agent');
  assert.equal(await t.service.tick(), 0, 'decided once');
});

test('the Project Manager away: the team decides at once', async () => {
  const t = setup(4, { settings: { away: true } });
  const e = await t.raise(t.designer, planAsk());
  assert.equal(e.teamDecides?.minutes, 0);
  assert.deepEqual(t.soon, [t.floor.id], 'a look soon');
  assert.match(escalateNote(e, false, 'Dana'), /at once \(the Project Manager is away\)/);
  assert.equal(await t.service.look(t.floor.id), 1);
  assert.equal(e.status, 'resolved');
  assert.match(e.resolution!.text, /the Project Manager is away/);
});

test('marked away while a window runs: it ends now', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  t.service.awayNow(t.floor.id);
  assert.equal(e.teamDecides?.until, t.now());
  assert.equal(await t.service.tick(), 1);
});

test('a veto before the deadline cancels it: the Project Manager’s decision, never answered by the office', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  t.advance(5 * MIN);
  const before = events.length;
  assert.equal(await t.service.veto(t.floor, e.id, { name: 'Keith' }), undefined);
  assert.equal(e.fyi, false);
  assert.equal(e.teamDecides?.state, 'vetoed');
  assert.deepEqual(e.teamDecides?.vetoed, { at: t.now(), by: 'Keith', after: false });
  const row = events.slice(before).find((x) => x.action === 'escalation.auto-decide-vetoed');
  assert.equal(row?.details?.after, false);
  assert.equal(row?.actor.kind, 'human');
  t.advance(60 * MIN);
  assert.equal(await t.service.tick(), 0);
  assert.equal(e.status, 'open', 'waits for the Project Manager');
  const { cards } = collectDecisions({ floor: t.floor.id, workers: [], pulls: [], floors: [], now: t.now(), roster: t.view() });
  const c = cards.find((x) => x.escalation === e.id)!;
  assert.equal(c.kind, 'decision');
  assert.ok(cardActs(c).includes('option'));
  assert.equal(await t.service.veto(t.floor, e.id, { name: 'Keith' }), 'Vetoed already by Keith');
});

test('veto / change with an answer sends it at once (the fixture where the Project Manager chose another option)', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  assert.equal(await t.service.veto(t.floor, e.id, { name: 'Keith' }, 'Go with: a) Keep the full scope'), undefined);
  assert.equal(e.status, 'resolved');
  assert.equal(e.resolution?.verdict, 'reply');
  assert.equal(e.resolution?.by, 'Keith');
  assert.equal(e.resolution?.text, 'Go with: a) Keep the full scope');
});

test('a veto after the deadline tells the agent to undo or change it', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  t.advance(31 * MIN);
  await t.service.tick();
  assert.equal(e.teamDecides?.state, 'decided');
  t.floor.prompts.length = 0;
  const before = events.length;
  assert.equal(await t.service.veto(t.floor, e.id, { name: 'Keith' }, 'Keep the full scope after all'), undefined);
  assert.equal(e.teamDecides?.state, 'vetoed');
  assert.equal(e.teamDecides?.vetoed?.after, true);
  const told = t.floor.prompts.find((p) => p.id === t.designer.id);
  assert.ok(told, 'typed to the agent');
  assert.match(told!.text, /VETOED by Keith .*overruled\. Instead: Keep the full scope after all/);
  assert.equal(events.slice(before).find((x) => x.action === 'escalation.auto-decide-vetoed')?.details?.after, true);
});

test('Noted can’t close a team-decides card in its window (the agent would never hear)', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  const err = await t.roster.escalations.resolve(t.floor, e.id, 'dismiss', '', 'Keith', 'noted', 0);
  assert.match(err ?? '', /The team decides this one when its veto window ends/);
  assert.equal(e.status, 'open');
  // Answering it in words is still the Project Manager's right.
  assert.equal(await t.roster.escalations.resolve(t.floor, e.id, 'reply', 'Go with a)', 'Keith', undefined, 0), undefined);
  t.advance(31 * MIN);
  assert.equal(await t.service.tick(), 0, 'answered already: nothing to decide');
});

test('a restart keeps the deadline: the window that ended while the office was off is decided at the next look', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  const until = e.teamDecides!.until!;
  await t.roster.file(t.floor.id).flushCritical();
  // The office comes back 40 minutes later: a new roster read from disk, a new module.
  const again = setup(4, { dataDir: t.dataDir, floor: t.floor });
  again.advance(40 * MIN);
  const back = again.roster.data(t.floor.id).escalations.find((x) => x.id === e.id)!;
  assert.equal(back.teamDecides?.state, 'pending');
  assert.equal(back.teamDecides?.until, until);
  assert.equal(await again.service.tick(), 1);
  assert.equal(back.status, 'resolved');
  assert.equal(back.teamDecides?.state, 'decided');
});

test('an Autonomous question goes to whoever covers Management, closed when the window ends once they answered', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, ask('Which page should I wireframe first?', { trigger: 'question' }));
  assert.equal(e.fyi, true);
  assert.equal(e.teamDecides?.mode, 'route');
  assert.deepEqual(e.teamDecides?.to, { role: 'pm', name: 'Pia' });
  const sent = t.floor.prompts.find((p) => p.id === t.coordinator.id);
  assert.ok(sent, 'the Coordinator is asked');
  assert.match(sent!.text, /Dana asked a question the team answers at autonomy level 4/);
  assert.match(sent!.text, new RegExp(`put ESC-${e.id} in your answer`));
  assert.match(escalateNote(e, false, 'Dana'), /^Sent to Pia first/);
  // A tell from someone else, or one that doesn't name it, isn't the answer.
  t.service.heardTell(t.floor.id, t.designer.id, t.coordinator.id, `ESC-${e.id}: thanks`);
  t.service.heardTell(t.floor.id, t.coordinator.id, t.designer.id, 'Start with the login page');
  assert.equal(e.teamDecides?.answered, undefined);
  t.service.heardTell(t.floor.id, t.coordinator.id, t.designer.id, `ESC-${e.id}: start with the login page`);
  assert.deepEqual(e.teamDecides?.answered, { at: t.now(), by: 'Pia' });
  t.advance(31 * MIN);
  assert.equal(await t.service.tick(), 1);
  assert.equal(e.status, 'resolved');
  assert.equal(e.resolution?.verdict, 'dismiss');
  assert.equal(e.teamDecides?.state, 'decided');
});

test('a routed question nobody answered in the window comes back to the Project Manager as a decision, never closed', async () => {
  const t = setup(4, { settings: { away: true } });
  const e = await t.raise(t.designer, ask('Which date format for the export?', { trigger: 'question' }));
  assert.equal(e.teamDecides?.mode, 'route');
  t.floor.prompts.length = 0;
  const before = events.length;
  assert.equal(await t.service.look(t.floor.id), 0);
  assert.equal(e.status, 'open', 'not closed');
  assert.equal(e.fyi, false, "the Project Manager's decision");
  assert.equal(e.teamDecides?.state, 'vetoed');
  assert.match(e.teamDecides?.vetoed?.text ?? '', /Pia didn't answer Dana in the window/);
  assert.equal(events.slice(before).find((x) => x.action === 'escalation.auto-decide-vetoed')?.actor.kind, 'office');
  assert.equal(events.slice(before).some((x) => x.action === 'escalation.auto-decided'), false);
  assert.match(t.floor.prompts.find((p) => p.id === t.coordinator.id)?.text ?? '', /don't answer it/);
  assert.equal(await t.service.tick(), 0);
});

test('an Autonomous question with a recommendation is routed too, never approved by the timer', async () => {
  assert.equal(teamDecidesMode(4, ask('Should approvals allow delegation?', { trigger: 'question', recommendation: 'Yes, one level' }), { routeTo: true }), 'route');
  assert.equal(teamDecidesMode(4, ask('Should approvals allow delegation?', { trigger: 'question', recommendation: 'Yes, one level' }), { routeTo: false }), undefined, 'nobody to send it to: the PM');
  const t = setup(4);
  const e = await t.raise(t.designer, ask('Should approvals allow delegation?', { trigger: 'question', options: ['Yes, one level', 'No'], recommendation: 'Yes, one level' }));
  assert.equal(e.teamDecides?.mode, 'route');
  assert.match(t.floor.prompts.find((p) => p.id === t.coordinator.id)?.text ?? '', /Dana proposes: Yes, one level/);
});

test('a veto before the deadline on a routed question tells the member the Project Manager took it over', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, ask('Which page should I wireframe first?', { trigger: 'question' }));
  t.floor.prompts.length = 0;
  assert.equal(await t.service.veto(t.floor, e.id, { name: 'Keith' }), undefined);
  assert.match(t.floor.prompts.find((p) => p.id === t.coordinator.id)?.text ?? '', /Keith took over Dana's question .*don't answer it/);
});

test('a question from the member who covers Management stays with the Project Manager (it would come straight back)', async () => {
  const t = setup(4);
  const e = await t.raise(t.coordinator, ask('Which page should the designer wireframe first?', { trigger: 'question' }));
  assert.equal(e.teamDecides, undefined);
  assert.equal(e.fyi, false);
});

test('the store keeps each project’s window and away, validates and audits the change', () => {
  const s = new AutoDecideStore(mkdtempSync(path.join(os.tmpdir(), 'ad-store-')));
  assert.deepEqual(s.get('p1'), { vetoMinutes: 30, away: false });
  assert.equal(s.set('p1', { vetoMinutes: 0 }, { name: 'Keith' }), 'vetoMinutes is a number of minutes from 1 to 1440');
  assert.equal(s.set('p1', { away: 'yes' }, { name: 'Keith' }), 'away is true or false');
  const before = events.length;
  const r = s.set('p1', { vetoMinutes: 10, away: true }, { name: 'Keith' }, 5);
  assert.deepEqual(r, { vetoMinutes: 10, away: true, by: 'Keith', at: 5 });
  assert.deepEqual(events.slice(before).map((x) => x.target?.id), ['auto-decide.vetoMinutes', 'auto-decide.away']);
  assert.deepEqual(s.get('p2'), { vetoMinutes: 30, away: false }, 'per project');
});

// ---- What the Project Manager keeps (the reviewers' cases) ----------------------------------------

test('a secret named the way env vars and code name it is credentials: GITHUB_TOKEN, MENDIX_PAT, AWS_SECRET_ACCESS_KEY, _authToken', () => {
  const cases: [string, string][] = [
    ['Need GITHUB_TOKEN set to push', 'Use the GITHUB_TOKEN from the PM .env'],
    ['CI needs MENDIX_PAT', 'Put MENDIX_PAT in user env'],
    ['The deploy step reads AWS_SECRET_ACCESS_KEY', 'Copy it into the pipeline'],
    ['npm publish needs _authToken in .npmrc', 'Add it to the user .npmrc'],
  ];
  for (const level of [3, 4] as const)
    for (const [title, recommendation] of cases) {
      assert.equal(teamDecidesMode(level, ask(title, { trigger: 'blocked', recommendation })), undefined, `${level}: ${title}`);
      assert.ok(pmKeeps(4, ask(title, { trigger: 'blocked', recommendation })), title);
    }
  // A design token is the team's work.
  assert.equal(teamDecidesMode(4, ask('Use the brand design tokens for the header', { trigger: 'plan', recommendation: 'Yes' })), 'decide');
});

test('data loss, credentials and person-only actions in the details or behind "option B" stay the Project Manager’s', () => {
  const plan = ask('Plan for the migration', { trigger: 'plan', options: ['A: re-map in place', 'B: rebuild the table'], recommendation: 'Go with option B', details: 'Option B drops the production Orders table and re-imports.' });
  assert.equal(teamDecidesMode(4, plan), undefined);
  assert.match(pmKeeps(4, plan)!, /lose data|delete/);
  // Behind the option the recommendation points to.
  assert.equal(teamDecidesMode(4, ask('Plan for the migration', { trigger: 'plan', options: ['a) Re-map in place', 'b) Truncate the import tables and reload'], recommendation: 'b)', details: '' })), undefined);
  assert.equal(teamDecidesMode(4, ask('How to unblock the pipeline', { trigger: 'blocked', recommendation: 'Option 2', options: ['Wait', 'Set the token from the PM .env'] })), undefined);
  for (const title of ['Remove the legacy Order entity and its rows', 'Reset the test database before the demo', 'Force-push main to fix history', 'Send the stakeholders the demo link', 'PM only: who owns the reporting module?'])
    assert.equal(teamDecidesMode(4, ask(title, { trigger: 'plan', recommendation: 'Do it' })), undefined, title);
  // Noise the details often carry doesn't: the team still decides a plain plan.
  assert.equal(teamDecidesMode(4, ask('Slice the import by module', { trigger: 'plan', recommendation: 'By module', details: 'Context: 3 modules, 40 microflows, tests green.' })), 'decide');
});

test('restarting what is not its own, or a machine-wide install, is never the team’s', () => {
  const rec = { trigger: 'needs-human' as const, recommendation: 'Do it' };
  for (const title of ['Restart the production runtime on the cloud node', 'Restart the shared database server']) {
    assert.equal(teamDecidesMode(3, ask(title, rec)), undefined, title);
    assert.equal(teamDecidesMode(4, ask(title, rec)), undefined, title);
  }
  for (const title of ['Install Python with the all-users installer', 'winget install the Git CLI', 'Install the JDK with choco']) assert.equal(teamDecidesMode(4, ask(title, rec)), undefined, title);
  assert.equal(teamDecidesMode(4, ask('Install Python into my user profile', rec)), 'decide');
});

// ---- Folding, a person's answer, a durable veto ---------------------------------------------------

test('the same ask again joins the pending card as a +1; one recommending something else hands it back to the Project Manager', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, ask('Plan: split auth into 3 slices', { trigger: 'plan', recommendation: 'slice by module' }));
  assert.equal(e.teamDecides?.state, 'pending');
  const same = await t.raise(t.coordinator, ask('Plan: split auth into 3 slices', { trigger: 'plan', recommendation: 'Slice by module' }));
  assert.equal(same.id, e.id, 'joined, not a second card');
  assert.equal(e.teamDecides?.state, 'pending', 'the same recommendation keeps it the team’s');
  const other = await t.raise(t.coordinator, ask('Plan: split auth into 3 slices', { trigger: 'plan', recommendation: 'slice by layer' }));
  assert.equal(other.id, e.id);
  assert.equal(t.roster.data(t.floor.id).escalations.filter((x) => x.status === 'open').length, 1);
  assert.equal(e.teamDecides?.state, 'vetoed');
  assert.equal(e.teamDecides?.vetoed?.by, TEAM_BY);
  assert.match(e.teamDecides?.vetoed?.text ?? '', /recommends something else/);
  assert.equal(e.fyi, false);
  t.advance(31 * MIN);
  assert.equal(await t.service.tick(), 0, 'never approved by the timer');
  // By its ESC id too.
  const t2 = setup(4);
  const e2 = await t2.raise(t2.designer, planAsk());
  const named = await t2.raise(t2.coordinator, ask(`Follow-up to ESC-${e2.id}: the 8-hour plan`, { trigger: 'plan', options: ['x', 'y'] }));
  assert.equal(named.id, e2.id);
  assert.equal(e2.teamDecides?.state, 'vetoed', "options with no recommendation ask for the Project Manager's decision");
});

test('a person answering the card in its window makes it theirs: the office never answers it as well, even if that answer’s outcome is unclear', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  t.advance(29 * MIN);
  // Typing the Project Manager's answer throws: its dispatch's outcome is unknown and the card stays open.
  const prompt = t.floor.prompt;
  t.floor.prompt = () => {
    throw new Error('terminal busy');
  };
  await t.roster.escalations.resolve(t.floor, e.id, 'reply', 'No, do X instead', 'Keith', undefined, 0);
  t.floor.prompt = prompt;
  assert.equal(e.teamDecides?.state, 'vetoed');
  assert.equal(e.teamDecides?.vetoed?.by, 'Keith');
  t.floor.prompts.length = 0;
  t.advance(5 * MIN);
  assert.equal(await t.service.tick(), 0);
  assert.equal(t.floor.prompts.some((p) => p.text.includes('go ahead with your recommendation')), false, 'never typed after the person’s answer');
});

test('the office marks it decided, on disk, before its answer goes', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  t.advance(31 * MIN);
  const answer = t.roster.escalations.answer.bind(t.roster.escalations);
  let seen: string | undefined;
  t.roster.escalations.answer = (async (...args: Parameters<typeof answer>) => {
    seen = e.teamDecides?.state;
    return answer(...args);
  }) as typeof answer;
  assert.equal(await t.service.tick(), 1);
  assert.equal(seen, 'decided');
});

test('a veto after the deadline for an agent not at work is durable: the undo replaces the owed go-ahead and is audited', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  // Dana goes home while the window runs.
  t.floor.map.delete(t.designer.id);
  Object.assign(t.roster.data(t.floor.id).members['lead-designer'], { phase: 'benched', workerId: undefined });
  t.advance(31 * MIN);
  assert.equal(await t.service.tick(), 1);
  assert.equal(e.teamDecides?.state, 'decided');
  assert.equal(e.resolution?.delivered, false, 'owed: typed when hired back');
  const before = events.length;
  assert.equal(await t.service.veto(t.floor, e.id, { name: 'Keith' }, 'Keep the full scope after all'), undefined);
  assert.equal(e.teamDecides?.state, 'vetoed');
  assert.equal(e.teamDecides?.vetoed?.after, true);
  assert.equal(e.resolution?.verdict, 'reply');
  assert.equal(e.resolution?.by, 'Keith');
  assert.equal(e.resolution?.delivered, false);
  assert.match(e.resolution!.text, /^VETOED by Keith/);
  const owed = t.roster.escalations.owed(t.floor, 'lead-designer').lines.join('\n');
  assert.match(owed, /VETOED by Keith .*Instead: Keep the full scope after all/);
  assert.doesNotMatch(owed, /go ahead with your recommendation: b\)/, 'the go-ahead is never owed without the veto');
  assert.equal(events.slice(before).find((x) => x.action === 'escalation.auto-decide-vetoed')?.details?.after, true);
});

test('marked decided but stopped before the answer was saved (a restart in between): decided again, never left unanswered', async () => {
  const t = setup(4);
  const e = await t.raise(t.designer, planAsk());
  t.advance(31 * MIN);
  e.teamDecides!.state = 'decided';
  await t.roster.file(t.floor.id).flushCritical();
  const again = setup(4, { dataDir: t.dataDir, floor: t.floor });
  again.advance(40 * MIN);
  const back = again.roster.data(t.floor.id).escalations.find((x) => x.id === e.id)!;
  assert.equal(back.status, 'open');
  assert.equal(await again.service.tick(), 1);
  assert.equal(back.status, 'resolved');
  assert.equal(back.resolution?.by, TEAM_BY);
});
