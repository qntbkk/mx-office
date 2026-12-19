// The hire guard (src/server/roster/hire-guard.ts): on a project with a team, a worker an agent asks to hire
// waits for the Project Manager's approval card (who asks, why, the model, the estimated cost, the desk);
// Approve starts it exactly as asked and tells the agent who it got, Reject tells the agent why; one card per
// request, kept across a restart; the autonomy table's "helper hires" row is off at every level and the
// project's own answer can let agents hire at once; a worker an agent hired is tagged off-team on the floor,
// the Agents page and the budget. With fake seams: nothing is really started.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HireGuard, PENDING_PER_AGENT, type HireGuardDeps } from '../src/server/roster/hire-guard.js';
import { forgetGuardCache, guardData, helperHiresOf, hireApprovals, liveHire, offTeamOf, offTeamRanking, offTeamRole } from '../src/server/roster/hire-guard-store.js';
import { BUSY_HOURS, DEFAULT_DAY_USD, estimateHire, familyOf, type CostSource } from '../src/server/roster/hire-cost.js';
import { HELPER_HIRES, estimateWords, helperHiresAllowed, offTeamLabel } from '../src/shared/roster/helper-hires.js';
import { readHireRequest, type HireRequest } from '../src/server/office-workers.js';
import { teamLookup } from '../src/client/pixel/teams.js';
import type { WorkerInfo } from '../src/shared/protocol.js';
import type { AgentInfo, SpendRow } from '../src/shared/budget/types.js';
import type { RankingReport } from '../src/shared/ranking/report.js';

const FLOOR = 'demo';

function worker(id: string, name: string, more: Partial<WorkerInfo> = {}): WorkerInfo {
  return { id, kind: 'agent', deskId: 'desk-2', name, color: '#fff', status: 'idle', acked: false, createdBy: 'Ada', createdAt: 0, cols: 80, rows: 24, viewers: [], viewerIds: [], ...more };
}

interface Fake {
  guard: HireGuard;
  deps: HireGuardDeps;
  spawned: { asker: { id: string; name: string }; ask: HireRequest; owner?: string; approvedBy?: string }[];
  told: { workerId: string; text: string }[];
  audits: string[];
  changed: number;
  toasts: string[];
  set(o: Partial<{ team: boolean; level: 1 | 2 | 3 | 4; desk: string | undefined; taken: string[]; spawnFails: string | undefined; gone: string[]; tellFails: string | undefined; def: { provider: 'claude' | 'codex'; model?: string } }>): void;
}

function fake(dataDir: string): Fake {
  const st = { team: true, level: 4 as 1 | 2 | 3 | 4, desk: 'desk-5' as string | undefined, taken: [] as string[], spawnFails: undefined as string | undefined, gone: [] as string[], tellFails: undefined as string | undefined, def: { provider: 'claude', model: 'sonnet' } as { provider: 'claude' | 'codex'; model?: string }, n: 0 };
  const f: Fake = {
    spawned: [],
    told: [],
    audits: [],
    changed: 0,
    toasts: [],
    set: (o) => Object.assign(st, o),
    guard: undefined as unknown as HireGuard,
    deps: undefined as unknown as HireGuardDeps,
  };
  f.deps = {
    dataDir,
    now: () => 1_000_000,
    hasTeam: () => st.team,
    level: () => st.level,
    roleOf: (_f, id) => (id === 'coord' ? 'pm' : undefined),
    // A member's worker of the day: the Coordinator woken again as coord2 after coord went.
    askerNow: (_f, id, role) => (!st.gone.includes(id) ? id : role === 'pm' && !st.gone.includes('coord2') ? 'coord2' : undefined),
    deskFree: (_f, desk) => !st.taken.includes(desk),
    freeDesk: () => st.desk,
    officeDefault: () => ({ ...st.def }),
    estimate: (_f, model) => ({ perHour: model === 'opus' ? 12 : 3, perDay: model === 'opus' ? 48 : 12, basis: 'a test rate' }),
    spawn: async (_f, asker, ask, owner, approvedBy) => {
      if (st.spawnFails) return { ok: false, status: 409, error: st.spawnFails };
      f.spawned.push({ asker, ask, owner, approvedBy });
      const n = ++st.n;
      return { ok: true, worker: worker(`new${n}`, `Pixel${n}`, { worktree: { path: 'wt', branch: `office/pixel-${n}`, base: 'abc' } }), desk: ask.desk ?? st.desk ?? 'desk-9' };
    },
    tell: (_f, workerId, text) => (st.tellFails ? st.tellFails : void f.told.push({ workerId, text })),
    changed: () => void f.changed++,
    toast: (_f, text) => void f.toasts.push(text),
    audit: (_f, action) => void f.audits.push(action),
  };
  f.guard = new HireGuard(f.deps);
  return f;
}

function tmp(t: { after(fn: () => void): void }): string {
  forgetGuardCache();
  const dir = mkdtempSync(path.join(tmpdir(), 'hire-guard-'));
  t.after(() => (forgetGuardCache(), rmSync(dir, { recursive: true, force: true })));
  return dir;
}

const COORD = { id: 'coord', name: 'Barbara' };
const ASK: HireRequest = { prompt: 'You are the Solo Lead.\nTake Stage 0 to the end.', model: 'opus', reason: 'The kickoff needs a Lead' };

test('the autonomy table row: helper hires ask the Project Manager at every level unless the project says otherwise', () => {
  assert.deepEqual(HELPER_HIRES, { 1: false, 2: false, 3: false, 4: false });
  for (const l of [1, 2, 3, 4] as const) {
    assert.equal(helperHiresAllowed(l), false, `level ${l}`);
    assert.equal(helperHiresAllowed(l, true), true);
    assert.equal(helperHiresAllowed(l, false), false);
  }
  assert.equal(offTeamLabel('Barbara'), 'Off-team · hired by Barbara');
});

test('a hire request may carry why it is needed', () => {
  assert.deepEqual(readHireRequest({ prompt: 'Fix it', reason: '  two suites\n at once ' }, ['claude']), { prompt: 'Fix it', reason: 'two suites at once' });
  assert.deepEqual(readHireRequest({ prompt: 'Fix it', reason: '   ' }, ['claude']), { prompt: 'Fix it' });
  assert.match(String(readHireRequest({ prompt: 'Fix it', reason: 3 }, ['claude'])), /reason is up to 1000 characters/);
});

test('without a team an agent hires as before: at once, no card, no tag', async (t) => {
  const f = fake(tmp(t));
  f.set({ team: false });
  const out = await f.guard.ask(FLOOR, COORD, ASK, 'acct-1');
  assert.equal(out.kind, 'hired');
  assert.equal(f.spawned.length, 1);
  assert.deepEqual(f.spawned[0], { asker: COORD, ask: ASK, owner: 'acct-1', approvedBy: undefined });
  assert.deepEqual(hireApprovals(f.deps.dataDir, FLOOR), []);
  assert.deepEqual(guardData(f.deps.dataDir, FLOOR).hired, []);
});

test("on a team's project the hire waits on a card with who, why, model, cost and desk, and the agent is told so", async (t) => {
  const f = fake(tmp(t));
  const out = await f.guard.ask(FLOOR, COORD, ASK, 'acct-1');
  assert.equal(out.kind, 'waiting');
  if (out.kind !== 'waiting') return;
  assert.equal(f.spawned.length, 0, 'nothing started');
  assert.equal(out.joined, false);
  assert.match(out.note, /^Asked the Project Manager to approve hiring a helper on opus \(hire-[0-9a-f]{8}\); wait for the answer\./);
  const [card] = hireApprovals(f.deps.dataDir, FLOOR);
  assert.equal(card.kind, 'hire');
  assert.equal(card.hireId, out.request.id);
  assert.equal(card.title, 'Barbara asks to hire a helper on opus');
  assert.deepEqual(card.hire, { by: 'Barbara', byRole: 'Project Coordinator', why: 'The kickoff needs a Lead', task: ASK.prompt, provider: 'claude', model: 'opus', desk: 'desk-5', estimate: { perHour: 12, perDay: 48, basis: 'a test rate' } });
  assert.match(estimateWords(card.hire!.estimate), /^about \$12\/hour, \$48 a busy day \(a test rate\)$/);
  assert.equal(f.changed, 1);
  assert.match(f.toasts[0], /Barbara asks to hire a helper on opus: see ✅ Approvals/);
  assert.deepEqual(f.audits, ['worker.hire-ask']);
  // No reason: the task's first line says why; no model: the office's default worker's.
  const plain = await f.guard.ask(FLOOR, { id: 'lead', name: 'Ada' }, { prompt: '## Run the test suite on module B\nthen report' }, undefined);
  assert.equal(plain.kind, 'waiting');
  const second = hireApprovals(f.deps.dataDir, FLOOR)[1].hire!;
  assert.equal(second.why, 'Run the test suite on module B');
  assert.equal(second.model, 'sonnet');
  assert.equal(second.byRole, undefined);
  // Another provider without a model: its default, said so.
  assert.equal(f.guard.modelOf(FLOOR, { prompt: 'x', provider: 'codex' }), "codex's default model");
});

test('one card per request: asking again joins it, and an agent has at most a few waiting', async (t) => {
  const f = fake(tmp(t));
  const first = await f.guard.ask(FLOOR, COORD, ASK, undefined);
  const again = await f.guard.ask(FLOOR, COORD, { ...ASK, prompt: `  ${ASK.prompt.replace('\n', '\n\n')} ` }, undefined);
  assert.equal(again.kind, 'waiting');
  if (first.kind !== 'waiting' || again.kind !== 'waiting') return;
  assert.equal(again.joined, true);
  assert.equal(again.request.id, first.request.id);
  assert.match(again.note, /Already asked .*Don't ask again/);
  assert.equal(hireApprovals(f.deps.dataDir, FLOOR).length, 1);
  for (let i = 1; i < PENDING_PER_AGENT; i++) await f.guard.ask(FLOOR, COORD, { prompt: `task ${i}` }, undefined);
  const over = await f.guard.ask(FLOOR, COORD, { prompt: 'one more' }, undefined);
  assert.equal(over.kind, 'refused');
  if (over.kind === 'refused') assert.equal(over.status, 429);
  // Another agent still may.
  assert.equal((await f.guard.ask(FLOOR, { id: 'lead', name: 'Ada' }, { prompt: 'one more' }, undefined)).kind, 'waiting');
});

test('a card survives a restart, and Approve starts exactly what was asked, as the asker, and tells it who it got', async (t) => {
  const dir = tmp(t);
  const before = fake(dir);
  const asked = await before.guard.ask(FLOOR, COORD, { ...ASK, desk: 'desk-3', issue: 12 }, 'acct-1');
  assert.equal(asked.kind, 'waiting');
  if (asked.kind !== 'waiting') return;
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'hire-guard', 'demo.json'), 'utf8')).requests[0].status, 'pending');
  // The office restarts: a fresh read of the file.
  forgetGuardCache();
  const f = fake(dir);
  assert.equal(hireApprovals(dir, FLOOR).length, 1);
  // The desk it asked for was taken meanwhile: the next free one.
  f.set({ taken: ['desk-3'] });
  const ok = await f.guard.approve(FLOOR, asked.request.id, 'Pat', 'acct-pm');
  assert.equal(ok.ok, true);
  assert.equal(f.spawned.length, 1);
  // The card's provider is written into the request: Approve starts exactly what it showed.
  assert.deepEqual(f.spawned[0], { asker: COORD, ask: { ...ASK, provider: 'claude', desk: undefined, issue: 12 }, owner: 'acct-1', approvedBy: 'Pat' });
  assert.deepEqual(hireApprovals(dir, FLOOR), []);
  const rec = guardData(dir, FLOOR).requests[0];
  assert.equal(rec.status, 'approved');
  assert.equal(rec.decidedBy, 'Pat');
  assert.equal(rec.workerName, 'Pixel1');
  assert.equal(f.told.length, 1);
  assert.equal(f.told[0].workerId, 'coord');
  assert.match(f.told[0].text, /The Project Manager \(Pat\) approved your helper hire \(hire-[0-9a-f]+\): Pixel1 is at desk-5 on branch office\/pixel-1 \(id new1\), on opus/);
  assert.deepEqual(f.audits, ['worker.hire-approve']);
  // Tagged off-team, on disk.
  forgetGuardCache();
  const pixel = worker('new1', 'Pixel1', { createdBy: 'Barbara' });
  assert.deepEqual(offTeamOf(dir, FLOOR, [pixel], () => false, new Set(['Barbara'])), [{ workerId: 'new1', name: 'Pixel1', by: 'Barbara', byWorkerId: 'coord', at: 1_000_000, approvedBy: 'Pat' }]);
  assert.deepEqual(offTeamOf(dir, FLOOR, [], () => false, new Set()), [], 'only those still on the floor');
  assert.equal(offTeamRole(dir, FLOOR, 'new1'), 'Off-team · hired by Barbara');
  assert.equal(offTeamRole(dir, FLOOR, 'someone'), undefined);
  // Decided once.
  const twice = await f.guard.approve(FLOOR, asked.request.id, 'Pat');
  assert.deepEqual(twice, { ok: false, status: 409, error: 'That hire was already approved by Pat' });
  assert.deepEqual(await f.guard.approve(FLOOR, 'hire-nope', 'Pat'), { ok: false, status: 404, error: 'No such hire request' });
});

test("Approve that can't start it (no desk) keeps the card; Reject starts nothing and tells the agent why", async (t) => {
  const f = fake(tmp(t));
  const a = await f.guard.ask(FLOOR, COORD, ASK, undefined);
  if (a.kind !== 'waiting') return assert.fail('not waiting');
  f.set({ spawnFails: 'Every desk and bean bag is taken: send someone home first' });
  assert.deepEqual(await f.guard.approve(FLOOR, a.request.id, 'Pat'), { ok: false, status: 409, error: 'Every desk and bean bag is taken: send someone home first' });
  assert.equal(hireApprovals(f.deps.dataDir, FLOOR).length, 1, 'still waiting');
  assert.equal(f.told.length, 0);
  const no = f.guard.reject(FLOOR, a.request.id, 'Pat', '  Hire the Lead from the Team tab\n instead ');
  assert.equal(no.ok, true);
  assert.equal(f.spawned.length, 0);
  assert.deepEqual(hireApprovals(f.deps.dataDir, FLOOR), []);
  assert.equal(guardData(f.deps.dataDir, FLOOR).requests[0].reason, 'Hire the Lead from the Team tab instead');
  assert.match(f.told[0].text, /The Project Manager \(Pat\) declined your request to hire a helper on opus \(hire-[0-9a-f]+\): Hire the Lead from the Team tab instead Don't start one another way/);
  assert.deepEqual(f.audits, ['worker.hire-ask', 'worker.hire-reject']);
  assert.equal(f.guard.reject(FLOOR, a.request.id, 'Pat', undefined).ok, false);
});

test("the project's own answer lets its agents hire at once, tagged off-team; back to asking follows the level", async (t) => {
  const f = fake(tmp(t));
  assert.deepEqual(helperHiresOf(f.deps.dataDir, FLOOR, 4), { allowed: false });
  f.guard.setAllow(FLOOR, true, 'Pat');
  assert.deepEqual(helperHiresOf(f.deps.dataDir, FLOOR, 2), { allowed: true, override: true });
  const out = await f.guard.ask(FLOOR, COORD, ASK, undefined);
  assert.equal(out.kind, 'hired');
  assert.equal(f.spawned.length, 1);
  assert.deepEqual(offTeamOf(f.deps.dataDir, FLOOR, [worker('new1', 'Pixel1')], () => false, new Set()).map((o) => [o.name, o.by, o.approvedBy]), [['Pixel1', 'Barbara', undefined]]);
  f.guard.setAllow(FLOOR, undefined, 'Pat');
  assert.deepEqual(helperHiresOf(f.deps.dataDir, FLOOR, 4), { allowed: false });
  assert.equal((await f.guard.ask(FLOOR, COORD, { prompt: 'another' }, undefined)).kind, 'waiting');
  assert.deepEqual(f.audits, ['roster.helper-hires', 'roster.helper-hires', 'worker.hire-ask']);
});

test("the estimate: this project's busy agent-days on the model's family, then the office's, else the default rate", () => {
  const agents: Record<string, AgentInfo> = { w1: { key: 'w1', name: 'A', role: 'Lead Developer', kind: 'worker' }, w2: { key: 'w2', name: 'B', role: 'Worker', kind: 'worker' }, 'w1/tester': { key: 'w1/tester', name: 'T', role: 'tester', kind: 'subagent', lead: 'w1' } };
  const row = (day: string, agent: string, model: string, cost: number): SpendRow => ({ day, agent, model, stage: '—', cost, calls: 1 });
  const here: CostSource = { label: 'this project', agents, rows: [row('2026-12-01', 'w1', 'claude-opus-4-5', 20), row('2026-12-01', 'w1', 'claude-opus-4-5', 10), row('2026-12-02', 'w1', 'opus', 40), row('2026-12-02', 'w2', 'opus', 60), row('2026-12-02', 'w2', 'sonnet', 99), row('2026-12-03', 'w1/tester', 'opus', 500), row('2026-12-03', 'w2', 'opus', 0.2)] };
  // w1 on 12-01: 30; w1 on 12-02: 40; w2 on 12-02: 60 (its Sonnet spend, the subagent and a barely-started day left out): median 40.
  assert.deepEqual(estimateHire('opus', 'claude', [here]), { perDay: 40, perHour: 40 / BUSY_HOURS, basis: `median of 3 Opus agent-days on this project, a busy day taken as ${BUSY_HOURS} hours` });
  // Too few Sonnet days here: the office's other projects.
  const office: CostSource = { label: "the office's other projects", agents, rows: [row('2026-11-01', 'w2', 'sonnet', 8), row('2026-11-02', 'w2', 'sonnet', 10), row('2026-11-03', 'w2', 'sonnet', 30), row('2026-11-04', 'w2', 'sonnet', 12)] };
  assert.equal(estimateHire('claude-sonnet-4-5', undefined, [here, office]).perDay, 11);
  assert.match(estimateHire('sonnet', undefined, [here, office]).basis, /4 Sonnet agent-days on the office's other projects/);
  // Nothing to go on: the default rate.
  assert.deepEqual(estimateHire('haiku', 'claude', []), { perDay: DEFAULT_DAY_USD.haiku, perHour: DEFAULT_DAY_USD.haiku / BUSY_HOURS, basis: "the office's default rate for Haiku; too little history to go on" });
  // Another provider isn't priced.
  assert.deepEqual(estimateHire('gpt-5', 'codex', [here]), { basis: "codex isn't priced by the office: its calls are counted, not its cost" });
  assert.equal(estimateWords({ basis: 'not priced' }), 'not priced');
  assert.equal(familyOf('claude-opus-4-5'), 'opus');
  assert.equal(familyOf(undefined), undefined);
});

test('a worker an agent hired is tagged off-team on the floor and the Agents page', async (t) => {
  const dir = tmp(t);
  const f = fake(dir);
  f.guard.setAllow(FLOOR, true, 'Pat');
  await f.guard.ask(FLOOR, COORD, ASK, undefined);
  const team = teamLookup([], offTeamOf(dir, FLOOR, [worker('new1', 'Pixel1')], () => false, new Set()));
  assert.deepEqual(team.tagFor(worker('new1', 'Pixel1', { task: { name: 'Stage 0', summary: '' } })), { text: 'off-team · hired by Barbara', short: 'off-team' });
  // Anyone else not on the team keeps their task as the tag.
  assert.deepEqual(team.tagFor(worker('other', 'Nova', { task: { name: 'Stage 0', summary: '' } })), { text: 'Stage 0' });
  const ranked = (id: string, role: 'worker' | 'pm') => ({ key: id, id, workerIds: [id], name: id, kind: 'agent', role, roleLabel: role === 'pm' ? 'Project Coordinator' : 'Worker', floor: FLOOR }) as unknown as RankingReport['workers'][number];
  const report = { workers: [ranked('new1', 'worker'), ranked('other', 'worker'), ranked('coord', 'pm')] } as RankingReport;
  const labelled = offTeamRanking(dir, report);
  assert.deepEqual(labelled.workers.map((w) => w.roleLabel), ['Off-team · hired by Barbara', 'Worker', 'Project Coordinator']);
  assert.equal(report.workers[0].roleLabel, 'Worker', 'the cached report is left as it was');
  assert.equal(offTeamRanking(dir, { workers: [ranked('other', 'worker')] } as RankingReport).workers[0].roleLabel, 'Worker');
});

test('the hire route, the roster, the budget and the Agents page each join the guard with a line, and lite.ts knows nothing of it', () => {
  const read = (p: string) => readFileSync(path.join(import.meta.dirname, '..', p), 'utf8');
  assert.match(read('src/server/hooks/office-workers.ts'), /return officeHire\(ctx, floor, me, body, res, row\);/);
  assert.doesNotMatch(read('src/server/hooks/office-workers.ts'), /workers\.spawn\(/, 'the spawn lives in hire-worker.ts');
  assert.match(read('src/server/roster/index.ts'), /out\.push\(\.\.\.hireApprovals\(this\.deps\.dataDir, floor\.id\)\);/);
  assert.match(read('src/server/budget/index.ts'), /offTeamRole\(ctx\.cfg\.dataDir, floorId, workerId, liveHireOf\(ctx, floorId, workerId\)\)/);
  assert.match(read('src/server/http/routes/ranking.ts'), /offTeamRanking\(ctx\.cfg\.dataDir, rankingReport\(ctx, floor\), \(f, id\) => liveHireOf\(ctx, f, id\)\)/);
  assert.match(read('src/server/hooks/office-queue.ts'), /if \(await queuedHire\(ctx, floor, agent, \{[^}]*\}, res\)\) return;/);
  assert.doesNotMatch(read('src/client/lite.ts'), /hire-guard|helper hire/i);
});

test('the model the card shows is the one Approve starts, whatever the office default is by then', async (t) => {
  const f = fake(tmp(t));
  // A provider named without a model is that provider's own default, not the office's default model.
  const named = await f.guard.ask(FLOOR, COORD, { prompt: 'named provider', provider: 'claude' }, undefined);
  if (named.kind !== 'waiting') return assert.fail('not waiting');
  assert.equal(named.request.card.model, "claude's default model");
  assert.deepEqual(named.request.ask, { prompt: 'named provider', provider: 'claude' });
  // Nothing named: the office's default worker as it is now, written into the request.
  const plain = await f.guard.ask(FLOOR, COORD, { prompt: 'nothing named' }, undefined);
  if (plain.kind !== 'waiting') return assert.fail('not waiting');
  assert.equal(plain.request.card.model, 'sonnet');
  assert.deepEqual(plain.request.ask, { prompt: 'nothing named', provider: 'claude', model: 'sonnet' });
  // The Project Manager switches the office's default worker, then approves the old cards.
  f.set({ def: { provider: 'claude', model: 'opus' } });
  assert.equal((await f.guard.approve(FLOOR, plain.request.id, 'Pat')).ok, true);
  assert.deepEqual(f.spawned[0].ask, { prompt: 'nothing named', provider: 'claude', model: 'sonnet' });
  assert.match(f.told[0].text, /, on sonnet,/);
  assert.equal((await f.guard.approve(FLOOR, named.request.id, 'Pat')).ok, true);
  assert.deepEqual(f.spawned[1].ask, { prompt: 'named provider', provider: 'claude' }, 'no model: the provider default, as the card said');
  // A model with no provider is the default worker's provider's.
  assert.deepEqual(f.guard.resolve(FLOOR, { prompt: 'x', model: 'haiku' }), { prompt: 'x', model: 'haiku', provider: 'claude' });
});

test("Approve waits while the asking agent isn't at work; a member woken again gets the answer; a failed tell warns the Project Manager", async (t) => {
  const f = fake(tmp(t));
  const lead = { id: 'lead', name: 'Ada' };
  const a = await f.guard.ask(FLOOR, lead, { prompt: 'one' }, undefined);
  if (a.kind !== 'waiting') return assert.fail('not waiting');
  // Ada (no member here) was sent home: nobody would direct the helper, so nothing starts and the card stays.
  f.set({ gone: ['lead'] });
  const no = await f.guard.approve(FLOOR, a.request.id, 'Pat');
  assert.equal(no.ok, false);
  if (!no.ok) assert.equal(no.status, 409), assert.match(no.error, /Ada isn't at work now .*wake Ada first, or Reject/);
  assert.equal(f.spawned.length, 0);
  assert.equal(hireApprovals(f.deps.dataDir, FLOOR).length, 1);
  // Reject still answers, and warns that Ada couldn't be told.
  const rej = f.guard.reject(FLOOR, a.request.id, 'Pat', undefined);
  assert.equal(rej.ok, true);
  if (rej.ok) assert.match(rej.warning ?? '', /Declined, but Ada couldn't be told \(Ada isn't at work now\)/);
  // The Coordinator asks, is benched, and is woken as another worker: that worker hires it and is told.
  const b = await f.guard.ask(FLOOR, COORD, { prompt: 'two' }, undefined);
  if (b.kind !== 'waiting') return assert.fail('not waiting');
  assert.equal(b.request.byRole, 'pm');
  f.set({ gone: ['lead', 'coord'] });
  const ok = await f.guard.approve(FLOOR, b.request.id, 'Pat');
  assert.equal(ok.ok, true);
  assert.equal(f.spawned[0].asker.id, 'coord2');
  assert.equal(f.told.at(-1)!.workerId, 'coord2');
  if (ok.ok) assert.equal(ok.warning, undefined);
  // The office refuses the message (a spend cap): the hire stands, the Project Manager is warned.
  const c = await f.guard.ask(FLOOR, { id: 'dev', name: 'Alan' }, { prompt: 'three' }, undefined);
  if (c.kind !== 'waiting') return assert.fail('not waiting');
  f.set({ tellFails: 'Spend cap reached: today is spent' });
  const capped = await f.guard.approve(FLOOR, c.request.id, 'Pat');
  assert.equal(capped.ok, true);
  if (capped.ok) assert.match(capped.warning ?? '', /Pixel2 started, but Alan couldn't be told \(Spend cap reached: today is spent\): tell Alan who it got, or send Pixel2 home/);
});

test('gated: a team and no leave to hire without asking (a board agent queueing a task goes through the guard then)', (t) => {
  const f = fake(tmp(t));
  assert.equal(f.guard.gated(FLOOR), true);
  f.set({ team: false });
  assert.equal(f.guard.gated(FLOOR), false);
  f.set({ team: true });
  f.guard.setAllow(FLOOR, true, 'Pat');
  assert.equal(f.guard.gated(FLOOR), false);
});

test('Not on the team: every agent at a desk who is no member, by the guard record or by who created it', async (t) => {
  const dir = tmp(t);
  const f = fake(dir);
  f.guard.setAllow(FLOOR, true, 'Pat');
  await f.guard.ask(FLOOR, COORD, ASK, undefined);
  const agents = new Set(['Barbara', 'Grace']);
  const here = [
    worker('new1', 'Pixel1', { createdBy: 'Barbara', createdAt: 5 }),
    // An agent's hire from before the guard: no record, but created by a member.
    worker('old', 'Pixel', { createdBy: 'Grace', createdAt: 7 }),
    // A person's hire from a desk, and a task a person queued.
    worker('desk', 'Nova', { createdBy: 'Sam', createdAt: 9 }),
    worker('q', 'Quill', { createdBy: 'Sam (queue)', createdAt: 11 }),
    // Not hires: a member, a board agent at its station, a shell.
    worker('m', 'Grace', { createdBy: 'Sam' }),
    worker('board', 'Task queue', { deskId: 'station-queue' }),
    worker('sh', 'Shell 🐚', { kind: 'shell' }),
  ];
  const rows = offTeamOf(dir, FLOOR, here, (id) => id === 'm', agents);
  assert.deepEqual(rows.map((o) => [o.name, o.by, !!o.byPerson]), [['Pixel1', 'Barbara', false], ['Pixel', 'Grace', false], ['Nova', 'Sam', true], ['Quill', 'Sam', true]]);
  assert.equal(offTeamRole(dir, FLOOR, 'old', liveHire(here[1], agents)), 'Off-team · hired by Grace');
  assert.equal(offTeamRole(dir, FLOOR, 'desk', liveHire(here[2], agents)), 'Not on the team · hired by Sam');
  // The Agents page reads the same.
  const ranked = (id: string) => ({ key: id, id, workerIds: [id], name: id, kind: 'agent', role: 'worker', roleLabel: 'Worker', floor: FLOOR }) as unknown as RankingReport['workers'][number];
  const live = (_f: string, id: string) => { const w = here.find((x) => x.id === id); return w ? liveHire(w, agents) : undefined; };
  assert.deepEqual(offTeamRanking(dir, { workers: [ranked('old'), ranked('desk'), ranked('gone')] } as RankingReport, live).workers.map((w) => w.roleLabel), ['Off-team · hired by Grace', 'Not on the team · hired by Sam', 'Worker']);
  // The 2D tag: an agent's hire is tagged off-team, a person's keeps its task.
  const team = teamLookup([], rows);
  assert.deepEqual(team.tagFor({ ...here[1], task: { name: 'Stage 0', summary: '' } }), { text: 'off-team · hired by Grace', short: 'off-team' });
  assert.deepEqual(team.tagFor({ ...here[2], task: { name: 'Docs', summary: '' } }), { text: 'Docs' });
});
