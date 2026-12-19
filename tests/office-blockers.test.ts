// The office owns its PostgreSQL credential, part 2 (server/pg-connection/, server/blockers/, shared/secret-text.ts):
// 🔌 Connections › PostgreSQL (live apps) is saved in the vault and beats the environment, which beats live-app.json,
// which beats the default, read again at every start; its route never gives a password back and audits saves without
// it; the office-owned "can't log in to PostgreSQL" blocker is one card per project (raised by an app start's own
// login test, joined by agents' escalations about it, refusing agents' app starts at once, closed only by the office's
// own test, its agents told once); and a password typed into a reply never reaches the roster, the agent or the audit.
// Every password here is a made-up string; psql is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { WorkerInfo } from '../src/shared/protocol.js';
import type { AuditInput } from '../src/shared/audit.js';
import type { RosterView } from '../src/shared/roster/types.js';
import { BLOCKED_ANSWER, CLEARED_NOTE, isCredentialCard, matchesBlocker } from '../src/shared/blockers.js';
import { redactSecrets, looksLikeSecret, SECRET_NOTE } from '../src/shared/secret-text.js';
import { collectDecisions } from '../src/shared/needsyou.js';
import { closeConnections, openConnections } from '../src/server/connections/store.js';
import { fileCipher } from '../src/server/connections/vault.js';
import { liveAppConfig, useSavedDb } from '../src/server/liveapp/config.js';
import { installPgConnection, pgConnectionView, removePgConnection, savePgConnection, testPgLogin, usePgPsql } from '../src/server/pg-connection/index.js';
import { pgConnectionRoutes } from '../src/server/http/routes/pg-connection.js';
import { Blockers } from '../src/server/blockers/index.js';
import { joinBlocker, blockersOf } from '../src/server/blockers/office.js';
import { AgentApps } from '../src/server/agent-app/service.js';
import { DbLoginError, isDbLoginFailure, loginError } from '../src/server/app-instance/db-diagnose.js';
import type { Psql } from '../src/server/app-instance/db.js';
import { AuditLog, useAudit } from '../src/server/audit/index.js';
import { Roster } from '../src/server/roster/index.js';
import type { TeamFloor } from '../src/server/roster/types.js';
import type { Ctx } from '../src/server/office/context.js';

const SAVED = 'saved-pass-9012';
const ENV = 'env-pass-5678';
const FILE = 'file-pass-1234';
const tmp = (p: string) => mkdtempSync(path.join(os.tmpdir(), p));

/** Every file under `dir`, read as text (to prove a secret is in none of them). */
function allText(dir: string): string {
  let out = '';
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    out += statSync(p).isDirectory() ? allText(p) : readFileSync(p, 'utf8');
  }
  return out;
}

function office() {
  closeConnections();
  const dir = tmp('pg-conn-');
  openConnections(dir, fileCipher);
  useAudit(new AuditLog(path.join(dir, 'audit')));
  installPgConnection();
  return dir;
}

const okPsql: Psql = async () => 't|t|t\n';
const refusedPsql: Psql = async () => {
  throw new Error('psql: error: connection to server at "127.0.0.1", port 5432 failed: FATAL:  password authentication failed for user "office"');
};

test('precedence: saved in Connections beats AGENT_OFFICE_LIVE_DB_PASSWORD, which beats live-app.json (byte order mark and all), which beats the default; no restart needed', async (t) => {
  const dir = office();
  t.after(() => (useSavedDb(undefined), closeConnections()));
  assert.equal(liveAppConfig(dir, {}).dbSource, 'default');
  writeFileSync(path.join(dir, 'live-app.json'), `\uFEFF${JSON.stringify({ dbHost: 'filehost:5433', dbUser: 'fileuser', dbPassword: FILE })}`);
  let c = liveAppConfig(dir, {});
  assert.deepEqual([c.dbSource, c.db.host, c.db.port, c.db.user, c.db.password], ['file', 'filehost', 5433, 'fileuser', FILE]);
  c = liveAppConfig(dir, { AGENT_OFFICE_LIVE_DB_PASSWORD: ENV });
  assert.deepEqual([c.dbSource, c.db.password], ['env', ENV]);
  // Saved while the office runs: the next read (the next app start) uses it.
  assert.equal(await savePgConnection({ host: 'db.example', port: '6543', user: 'office', password: SAVED }, { name: 'Ada' }), undefined);
  c = liveAppConfig(dir, { AGENT_OFFICE_LIVE_DB_PASSWORD: ENV, AGENT_OFFICE_LIVE_DB_USER: 'envuser' });
  assert.deepEqual([c.dbSource, c.db.host, c.db.port, c.db.user, c.db.password], ['connections', 'db.example', 6543, 'office', SAVED]);
  // A save with an empty password keeps the saved one; IPv6 keeps working through "host:port".
  assert.equal(await savePgConnection({ host: '[::1]', port: 5432, user: 'office', password: '' }, { name: 'Ada' }), undefined);
  c = liveAppConfig(dir, {});
  assert.deepEqual([c.db.host, c.db.port, c.db.password], ['::1', 5432, SAVED]);
  // Refused shapes, before anything is saved.
  assert.match((await savePgConnection({ host: 'user@db', port: 5432, user: 'office' }, { name: 'Ada' })) ?? '', /host/);
  assert.match((await savePgConnection({ host: 'db', port: 70000, user: 'office' }, { name: 'Ada' })) ?? '', /port/);
  assert.match((await savePgConnection({ host: 'db', port: 5432, user: 'my user' }, { name: 'Ada' })) ?? '', /user/);
  assert.match((await savePgConnection({ host: 'db', port: 5432, user: 'office', password: 'a\nb' }, { name: 'Ada' })) ?? '', /line break/);
  // Forgotten: back to the environment, then the file.
  assert.equal(removePgConnection({ name: 'Ada' }), undefined);
  assert.equal(liveAppConfig(dir, { AGENT_OFFICE_LIVE_DB_PASSWORD: ENV }).dbSource, 'env');
  assert.equal(liveAppConfig(dir, {}).dbSource, 'file');
  // The audit log says who saved what, never the password.
  const audit = allText(path.join(dir, 'audit'));
  assert.match(audit, /saved the live apps’ PostgreSQL login: db\.example:6543 as office, with a password/);
  assert.ok(!audit.includes(SAVED), 'no password in the audit log');
});

test('Test login: what the role may do in words, kept with the login it tested (a changed login shows as untested), never the password', async (t) => {
  const dir = office();
  t.after(() => (useSavedDb(undefined), usePgPsql(undefined), closeConnections()));
  await savePgConnection({ host: '127.0.0.1', port: 5432, user: 'office', password: SAVED }, { name: 'Ada' });
  const ok = await testPgLogin(dir, okPsql);
  assert.deepEqual([ok.ok, ok.state], [true, 'ok']);
  assert.match(ok.text, /Logged in to 127\.0\.0\.1:5432 as office \(a superuser\)/);
  assert.equal(pgConnectionView(dir).check?.ok, true);
  const weak = await testPgLogin(dir, async () => 'f|t|f');
  assert.equal(weak.state, 'weak');
  const bad = await testPgLogin(dir, refusedPsql);
  assert.deepEqual([bad.ok, bad.state], [false, 'refused']);
  assert.match(bad.text, /refused office .*saved here in Connections/);
  // Another user: the last check was of another login.
  await savePgConnection({ host: '127.0.0.1', port: 5432, user: 'other', password: '' }, { name: 'Ada' });
  assert.equal(pgConnectionView(dir).check, undefined);
  assert.ok(!JSON.stringify(pgConnectionView(dir)).includes(SAVED));
});

/** Calls the route the way the server does; the status and the JSON it sent. */
async function call(ctx: Ctx, method: 'GET' | 'POST', p: string, body?: object, admin = true) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method, headers: { host: 'office.test', origin: 'http://office.test', 'content-type': 'application/json' } });
  let status = 0;
  let raw = '';
  const res = { writeHead: (s: number) => ((status = s), res), end: (s: string) => void (raw = s), headersSent: false, setHeader() {} };
  const c = { ...ctx, meOf: () => ({ admin }) } as unknown as Ctx;
  await pgConnectionRoutes.pg.handle(c, { req, res, path: p, url: new URL(`http://office.test${p}`), session: {} } as never);
  return { status, raw, data: raw ? JSON.parse(raw) : undefined };
}

test('the route: admins only; a save goes into the vault and is tested; no answer ever carries the password', async (t) => {
  const dir = office();
  usePgPsql(okPsql);
  t.after(() => (useSavedDb(undefined), usePgPsql(undefined), closeConnections()));
  const ctx = { cfg: { dataDir: dir, trustProxy: false }, floors: new Map() } as unknown as Ctx;
  assert.equal((await call(ctx, 'GET', '/api/pg-connection', undefined, false)).status, 403);
  assert.equal((await call(ctx, 'POST', '/api/pg-connection', { host: 'db.example', port: 5432, user: 'office', password: SAVED }, false)).status, 403);
  const saved = await call(ctx, 'POST', '/api/pg-connection', { host: 'db.example', port: 5432, user: 'office', password: SAVED, by: 'Ada' });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.source, 'connections');
  assert.equal(saved.data.saved.password, true);
  assert.equal(saved.data.check.ok, true);
  assert.ok(!saved.raw.includes(SAVED), 'the save’s answer has no password');
  const got = await call(ctx, 'GET', '/api/pg-connection');
  assert.deepEqual([got.status, got.data.host, got.data.user], [200, 'db.example', 'office']);
  assert.ok(!got.raw.includes(SAVED), 'the view has no password');
  const tested = await call(ctx, 'POST', '/api/pg-connection/test', {});
  assert.ok(tested.data.check.ok && !tested.raw.includes(SAVED));
  // In the vault it is encrypted (the file cipher here: base64), never the plain value.
  assert.ok(!readFileSync(path.join(dir, 'credentials.json'), 'utf8').includes(SAVED));
  assert.equal((await call(ctx, 'POST', '/api/pg-connection/remove', {})).data.source, 'default');
});

function blockers(o: { ok?: boolean } = {}) {
  const dir = tmp('blockers-');
  const told: { floor: string; id: string; text: string }[] = [];
  const audits: string[] = [];
  let checks = 0;
  const state = { ok: o.ok ?? false };
  const b = new Blockers({
    dataDir: dir,
    check: async () => (checks++, await new Promise((r) => setTimeout(r, 5)), state.ok ? { ok: true, text: 'Logged in to 127.0.0.1:5432 as office (a superuser)' } : { ok: false, text: 'PostgreSQL at 127.0.0.1:5432 refused office' }),
    tell: (floor, id, text) => (told.push({ floor, id, text }), true),
    audit: (_f, action) => void audits.push(action),
    now: () => 1_000,
  });
  return { b, dir, told, audits, state, checks: () => checks };
}

const WORDS = 'The office can’t log in to PostgreSQL at 127.0.0.1:5432 as office: the server refused it.';

test('the blocker: one record per project and kind, agents’ app starts refused at once, matching escalations join, closed only by the office’s own test, every agent told once', async () => {
  const x = blockers();
  x.b.raise('shop', 'db-login', WORDS, { id: 'w1', name: 'Barbara' });
  x.b.raise('shop', 'db-login', `${WORDS} (again)`, { id: 'w2', name: 'Guido' });
  assert.equal(x.b.view('shop').length, 1, 'one card however many agents hit it');
  assert.deepEqual(x.b.view('shop')[0].blocked.map((a) => a.name), ['Barbara', 'Guido']);
  assert.deepEqual(x.audits.filter((a) => a === 'blocker.raised'), ['blocker.raised']);
  // An agent's start: refused at once, held back once.
  assert.equal(x.b.refuse('shop', { id: 'w3', name: 'Margaret' }), BLOCKED_ANSWER['db-login']);
  assert.equal(x.b.refuse('shop', { id: 'w3', name: 'Margaret' }), BLOCKED_ANSWER['db-login']);
  assert.equal(x.b.view('shop')[0].blocked.length, 3);
  assert.equal(x.b.refuse('crm', { id: 'w9', name: 'Other' }), undefined, 'another project is not blocked');
  // Escalations: the deterministic keyword rule.
  assert.ok(x.b.join('shop', { id: 'w1', name: 'Barbara' }, { title: 'Re-check failed: the office still can’t use the PostgreSQL password', details: 'set PGPASSWORD?' }));
  assert.equal(x.b.join('shop', { id: 'w1', name: 'Barbara' }, { title: 'Which colour for the header?', details: 'Blue or green.' }), undefined);
  assert.equal(x.b.view('shop')[0].joined.length, 1);
  // Kept across a restart.
  const again = new Blockers({ dataDir: x.dir, check: async () => ({ ok: false, text: '' }), tell: () => true, audit: () => {} });
  assert.equal(again.view('shop')[0].blocked.length, 3);
  // The office's test still fails: the card stays, nobody is told.
  const still = await x.b.recheck({ floor: 'shop', why: 'Re-check now' });
  assert.deepEqual([still.cleared.length, x.b.view('shop').length, x.told.length], [0, 1, 0]);
  assert.equal(x.b.view('shop')[0].lastCheck?.ok, false);
  // Fixed: three re-checks at once run one test; the card closes and each agent hears it once.
  x.state.ok = true;
  const n = x.checks();
  const [a] = await Promise.all([x.b.recheck({ why: 'a Connections save' }), x.b.recheck({ why: 'the timer' }), x.b.recheck({ kind: 'db-login', why: 'Re-check now' })]);
  assert.equal(x.checks() - n, 1, 'one test for the three asks');
  assert.equal(a.cleared.length, 1);
  assert.equal(x.b.view('shop').length, 0);
  assert.deepEqual(x.told.map((t) => t.id).sort(), ['w1', 'w2', 'w3']);
  assert.ok(x.told.every((t) => t.text === CLEARED_NOTE['db-login']));
  await x.b.recheck({ why: 'the timer' });
  assert.equal(x.told.length, 3, 'told once');
  assert.equal(x.b.refuse('shop', { id: 'w3', name: 'Margaret' }), undefined, 'app starts go through again');
  assert.ok(x.audits.includes('blocker.cleared'));
});

test('the keyword rule: the database login failure joins (a database word with a login word, or PGPASSWORD, pgpass); other work and database questions do not', () => {
  for (const t of ['No local PostgreSQL superuser', 'pgpass.conf written', 'Database login fails', 'Credentials needed for postgres', 'set PGPASSWORD']) assert.ok(matchesBlocker('db-login', t), t);
  for (const t of ['Merge PR #12', 'Which page layout?', 'Approve the BRD']) assert.equal(matchesBlocker('db-login', t), false, t);
  // A migration's ordinary questions that mention the database or a credential still reach the Project Manager.
  for (const t of ['Should Order.Status be stored in the database or computed?', 'Database migration: keep the legacy table names?', 'Which credentials should the SFTP integration use?', 'The Marketplace download needs my Mendix credential', 'Should the legacy Orders database table keep its soft-delete flag?']) assert.equal(matchesBlocker('db-login', t), false, t);
  assert.ok(isCredentialCard('PostgreSQL password authentication failed'));
  assert.equal(isCredentialCard('Which credentials should the SFTP integration use?'), false);
});

test('an agent’s app start: refused at once while the blocker is open (nothing built), and a start the office’s own login test failed raises it', async () => {
  const root = tmp('blk-apps-');
  const x = blockers();
  let booted = 0;
  let fail: Error = new DbLoginError(WORDS, 'refused');
  const apps = new AgentApps({
    dataDir: root,
    floorDir: (id) => (id === 'shop' ? root : undefined),
    boot: async () => {
      booted++;
      throw fail;
    },
    freeMemory: async () => 8 * 1024 ** 3,
    leftovers: { list: async () => [], kill: () => {} },
    refuse: (f, w) => x.b.refuse(f, w),
    onFailed: (e, err) => void (isDbLoginFailure(err) && x.b.raise(e.floorId, 'db-login', err.message, { id: e.workerId, name: e.worker })),
  });
  const first = await apps.start('shop', { id: 'w1', name: 'Barbara' }, 'a'.repeat(40));
  assert.ok(typeof first !== 'string');
  await apps.all()[0].started;
  assert.equal(x.b.view('shop').length, 1, 'the failed start raised the one card');
  assert.equal(x.b.view('shop')[0].text, WORDS);
  const second = await apps.start('shop', { id: 'w2', name: 'Guido' }, 'b'.repeat(40));
  assert.equal(second, BLOCKED_ANSWER['db-login']);
  assert.equal(booted, 1, 'nothing built, no login tried');
  // Any other failure raises nothing.
  const y = blockers();
  fail = new Error('the build failed: CE1613');
  const other = new AgentApps({ dataDir: tmp('blk-apps2-'), floorDir: () => root, boot: async () => { throw fail; }, freeMemory: async () => 8 * 1024 ** 3, leftovers: { list: async () => [], kill: () => {} }, onFailed: (e, err) => void (isDbLoginFailure(err) && y.b.raise(e.floorId, 'db-login', err.message)) });
  await other.start('shop', { id: 'w1', name: 'Barbara' }, 'c'.repeat(40));
  await other.all()[0].started;
  assert.equal(y.b.view('shop').length, 0);
});

test('only a login the office’s own test found failing raises the blocker: not a missing psql, not an unclear test', () => {
  assert.ok(isDbLoginFailure(loginError('w', { state: 'refused', said: 'x' })));
  assert.ok(isDbLoginFailure(loginError('w', { state: 'unreachable', said: 'x' })));
  assert.ok(isDbLoginFailure(loginError('w', { state: 'ok', superuser: false, createdb: false, createrole: false })));
  assert.equal(isDbLoginFailure(loginError('w', { state: 'no-psql', said: 'ENOENT' })), false);
  assert.equal(isDbLoginFailure(loginError('w', { state: 'other', said: '?' })), false);
});

test('an agent’s escalation about the open blocker joins it with what to tell the agent; one about something else is raised as usual', () => {
  const ctx = { cfg: { dataDir: tmp('blk-join-') }, floors: new Map() } as unknown as Ctx;
  assert.equal(joinBlocker(ctx, 'shop', { id: 'w1', name: 'Barbara' }, { title: 'PGPASSWORD still wrong' }), undefined, 'nothing open: raised as usual');
  blockersOf(ctx).raise('shop', 'db-login', WORDS);
  const j = joinBlocker(ctx, 'shop', { id: 'w1', name: 'Barbara' }, { title: 'Can you set the postgres superuser password?', details: '' });
  assert.equal(j?.kind, 'db-login');
  assert.match(j!.note, /Nothing new was raised.*told once when it’s fixed/);
  assert.equal(joinBlocker(ctx, 'shop', { id: 'w1', name: 'Barbara' }, { title: 'Approve the page layout' }), undefined);
});

test('Needs you: the blocker is one hands-on card with its own buttons, however many agents it holds back', () => {
  const x = blockers();
  x.b.raise('shop', 'db-login', WORDS, { id: 'w1', name: 'Barbara' });
  x.b.refuse('shop', { id: 'w2', name: 'Guido' });
  x.b.join('shop', { id: 'w3', name: 'Margaret' }, { title: 'Database credential failing' });
  const { cards, needs } = collectDecisions({ floor: 'shop', workers: [], pulls: [], floors: [], blockers: { floor: 'shop', blockers: x.b.view('shop'), admin: true } });
  const mine = cards.filter((c) => c.blocker);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].kind, 'hands-on');
  assert.equal(mine[0].question, 'The office can’t log in to PostgreSQL');
  assert.match(mine[0].need.text, /Barbara, Guido, Margaret waiting/);
  assert.equal(needs.filter((n) => n.kind === 'blocker').length, 1);
  assert.equal(collectDecisions({ floor: 'crm', workers: [], pulls: [], floors: [], blockers: { floor: 'shop', blockers: x.b.view('shop'), admin: true } }).cards.filter((c) => c.blocker).length, 0, 'not on another project');
});

test('redaction: a password, token or URL password typed into a reply is taken out, however short; talk about passwords is not', () => {
  const r = (s: string) => redactSecrets(s).text;
  assert.equal(r('The postgres password is x'), `The postgres password is ${SECRET_NOTE}`);
  assert.equal(r('user postgres, password: hunter2'), `user postgres, password: ${SECRET_NOTE}`);
  assert.equal(r('PGPASSWORD=a then retry'), `PGPASSWORD=${SECRET_NOTE} then retry`);
  assert.equal(r('postgres://postgres:s3cr3t@localhost:5432/db'), `postgres://postgres:${SECRET_NOTE}@localhost:5432/db`);
  assert.equal(r('I set the superuser password to "two words"'), `I set the superuser password to ${SECRET_NOTE}`);
  assert.equal(r('token ghp_abcdefghijklmnopqrstuvwxyz1234'), `token ${SECRET_NOTE}`);
  for (const s of ['the password is wrong.', 'password authentication failed for user "postgres"', 'send the token to Ada', 'Approve: go with option 2', `password: ${SECRET_NOTE}`]) assert.equal(r(s), s, s);
  assert.ok(looksLikeSecret('pw = abc'));
  assert.equal(looksLikeSecret('Yes, use the default'), false);
});

test('redaction: the ways a Project Manager actually types a password are caught, even one character long', () => {
  const r = (s: string) => redactSecrets(s).text;
  assert.equal(r('user mendix, password q'), `user mendix, password ${SECRET_NOTE}`);
  assert.equal(r('using user mendix and password Abc123'), `using user mendix and password ${SECRET_NOTE}`);
  assert.equal(r('the password for postgres is q'), `the password for postgres is ${SECRET_NOTE}`);
  assert.equal(r('password is now Abc123'), `password is now ${SECRET_NOTE}`);
  assert.equal(r('PGPASSWORD Abc123'), `PGPASSWORD ${SECRET_NOTE}`);
  assert.equal(r('DB pass is Abc123'), `DB pass is ${SECRET_NOTE}`);
  assert.equal(r('password q then retry'), `password ${SECRET_NOTE} then retry`);
});

test('redaction: talk about passwords and tokens reaches the agent as it was typed', () => {
  const r = (s: string) => redactSecrets(s);
  for (const s of [
    'The password should be hashed with BCrypt, min length 12.',
    'The token was revoked yesterday, re-issue it',
    'Password: use the one in Connections',
    'The secret is to keep the seed off',
    'the password is a secret',
    'the password field is empty',
    'first pass: 3 errors',
    'Reset your password please',
  ]) assert.deepEqual(r(s), { text: s, redacted: 0 }, s);
});

class FakeFloor implements TeamFloor {
  id = `f${Math.random().toString(36).slice(2, 8)}`;
  name = 'test';
  dir = tmp('blk-floor-');
  map = new Map<string, WorkerInfo>();
  typed: string[] = [];
  workers = () => [...this.map.values()];
  worker = (id: string) => this.map.get(id);
  hire = async () => 'no';
  stop = async () => {};
  prompt = (_id: string, text: string) => void this.typed.push(text);
  wake = () => undefined;
  rename = () => {};
  cwdOf = () => this.dir;
  openPulls = () => [];
  toast = () => {};
  changed = () => {};
  activity = () => {};
  judged = () => {};
}

test('an escalation answered with the password: the roster, the agent and the audit get the note, never the value', async () => {
  const events: AuditInput[] = [];
  useAudit({ append: (e: AuditInput) => (events.push(e), { ...e, id: String(events.length), at: Date.now(), prev: '', hash: '' }) } as never);
  const floor = new FakeFloor();
  const dataDir = tmp('blk-roster-');
  const roster = new Roster({ dataDir, floors: () => [floor], makeIssue: async () => ({ number: 7 }), analysis: () => '', now: () => Date.now() }, 0);
  const w = { id: 'w1', kind: 'agent', name: 'Guido', status: 'idle', viewers: [] } as unknown as WorkerInfo;
  floor.map.set(w.id, w);
  const { escalation: e } = roster.escalations.raiseOrJoin(floor, w, { urgency: 'urgent', title: 'No local PostgreSQL superuser', details: 'What is the postgres password?', options: [] });
  const err = await roster.escalations.resolve(floor, e.id, 'reply', 'The postgres password is q', 'Keith');
  assert.equal(err, undefined);
  const after = roster.data(floor.id).escalations.find((x) => x.id === e.id)!;
  assert.ok(after.resolution?.text?.includes(SECRET_NOTE));
  assert.ok(!/password is q\b/.test(JSON.stringify(after)), 'the roster keeps the note, not the value');
  assert.ok(floor.typed.length > 0 && floor.typed.every((t) => !/password is q\b/.test(t)), 'the agent is typed the note');
  assert.ok(!/password is q\b/.test(JSON.stringify(events)), 'the audit has no value');
  await roster.file(floor.id).flushSoon();
  assert.ok(!/password is q\b/.test(allText(dataDir)), 'nothing on disk has it (roster, answers, dispatch, tasks)');
  void ({} as RosterView);
});
