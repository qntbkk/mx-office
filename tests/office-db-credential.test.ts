// The office's own PostgreSQL credential, part 1 (config and diagnosis): live-app.json is read whatever
// Windows PowerShell saved it with (a UTF-8 byte order mark) and a file that can't be used is said, never
// quietly the built-in password; an empty AGENT_OFFICE_LIVE_DB_PASSWORD counts as not set; the config says
// where its password came from; a login the office can't make is said in the office's words (host, port,
// user, where the password came from, that PGPASSWORD, pgpass.conf and PATH don't count, and that only the
// Project Manager can fix it in Connections › PostgreSQL), never with the password; first-run's postgres row
// logs in rather than knocking on the port; the Playbook tells agents to report it once and leave the
// machine alone; and the 🌐 Live app tab reads the settings again rather than keeping them from the start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { handEditedObject, parseHandEdited, readHandEdited } from '../src/server/durable/hand-edited.js';
import { liveAppConfig, useSavedDb } from '../src/server/liveapp/config.js';
import { dbLoginWords, diagnoseDbFailure, diagnoseDbLogin, LOGIN_CHANGED, loginError, ONLY_THE_PM, staleLoginError, testDbLogin, WORDS_MAX, type DbLogin } from '../src/server/app-instance/db-diagnose.js';
import { livePg } from '../src/server/data-impact/index.js';
import { ENV_LIVE } from '../src/shared/data-impact.js';
import { maskPassword, type Psql } from '../src/server/app-instance/db.js';
import { checkOne, type CheckDeps } from '../src/server/first-run/checks.js';
import { RUNTIME_RULE } from '../src/server/agent-app/playbook.js';
import { LiveApps } from '../src/server/liveapp/index.js';

const SECRET = 'Sample-pw-7781';
const tmp = () => mkdtempSync(path.join(tmpdir(), 'office-db-'));
const BOM = '\uFEFF';

test('a hand-edited JSON file: a byte order mark is skipped, a missing file is nothing, anything else is a problem that never quotes the text', () => {
  const dir = tmp();
  try {
    const f = path.join(dir, 'live-app.json');
    assert.deepEqual(readHandEdited(f), {}, 'no file: no value, no problem');
    writeFileSync(f, `${BOM}{"dbPassword":"${SECRET}"}`, 'utf8');
    assert.deepEqual(readHandEdited(f).value, { dbPassword: SECRET });
    writeFileSync(f, `{"dbPassword":"${SECRET}",}`, 'utf8');
    const bad = readHandEdited(f);
    assert.equal(bad.value, undefined);
    assert.match(bad.problem ?? '', /^live-app\.json isn't valid JSON/);
    assert.ok(!bad.problem?.includes(SECRET), 'JSON.parse’s quote of the text is never passed on');
    writeFileSync(f, '[1, 2]');
    assert.match(handEditedObject(f).problem ?? '', /isn't a JSON object/);
    writeFileSync(f, `${BOM}  `);
    assert.match(parseHandEdited(`${BOM}  `, 'x.json').problem ?? '', /x\.json is empty/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('liveAppConfig: a file saved with a byte order mark counts, an empty environment variable doesn’t, and it says where the password came from', () => {
  const dir = tmp();
  try {
    const f = path.join(dir, 'live-app.json');
    assert.equal(liveAppConfig(dir, {}, dir).dbSource, 'default');
    // What Windows PowerShell 5.1's Set-Content -Encoding UTF8 writes.
    writeFileSync(f, `${BOM}${JSON.stringify({ dbUser: 'postgres', dbPassword: SECRET })}`, 'utf8');
    const fromFile = liveAppConfig(dir, {}, dir);
    assert.equal(fromFile.db.password, SECRET);
    assert.equal(fromFile.dbSource, 'file');
    assert.equal(fromFile.fileProblem, undefined);
    // An empty variable (set but blank in the office's start script) is as good as not set.
    assert.equal(liveAppConfig(dir, { AGENT_OFFICE_LIVE_DB_PASSWORD: '' }, dir).dbSource, 'file');
    const env = liveAppConfig(dir, { AGENT_OFFICE_LIVE_DB_PASSWORD: 'from-env-1' }, dir);
    assert.deepEqual([env.db.password, env.dbSource], ['from-env-1', 'env']);
    // A file that won't parse: said (never its text), and the default is named as the source.
    writeFileSync(f, `{ "dbPassword": "${SECRET}" `, 'utf8');
    const broken = liveAppConfig(dir, {}, dir);
    assert.equal(broken.dbSource, 'default');
    assert.match(broken.fileProblem ?? '', /live-app\.json isn't valid JSON .*its settings are ignored/);
    assert.ok(!broken.fileProblem?.includes(SECRET));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('liveAppConfig: the login saved in Connections beats the environment and the file', () => {
  const dir = tmp();
  try {
    writeFileSync(path.join(dir, 'live-app.json'), JSON.stringify({ dbPassword: 'file-pw-1' }));
    useSavedDb(() => ({ password: 'saved-pw-1', user: 'office_admin', host: 'db.example:5440' }));
    const c = liveAppConfig(dir, { AGENT_OFFICE_LIVE_DB_PASSWORD: 'env-pw-1', AGENT_OFFICE_LIVE_DB_USER: 'other' }, dir);
    assert.deepEqual(c.db, { host: 'db.example', port: 5440, user: 'office_admin', password: 'saved-pw-1' });
    assert.equal(c.dbSource, 'connections');
    // Nothing saved there: the next source as before.
    useSavedDb(() => ({}));
    assert.equal(liveAppConfig(dir, { AGENT_OFFICE_LIVE_DB_PASSWORD: 'env-pw-1' }, dir).dbSource, 'env');
    useSavedDb(() => {
      throw new Error('vault closed');
    });
    assert.equal(liveAppConfig(dir, {}, dir).dbSource, 'file', 'a saved login that can’t be read is passed over');
  } finally {
    useSavedDb(undefined);
    rmSync(dir, { recursive: true, force: true });
  }
});

const db = { host: '127.0.0.1', port: 5432, user: 'postgres', password: SECRET };
const fails = (said: string): Psql => async () => {
  throw new Error(`psql: ${said}`);
};

test('the office’s login test: what the role may do, or why it couldn’t log in', async () => {
  assert.deepEqual(await testDbLogin(db, async () => 't|t|t\n'), { state: 'ok', superuser: true, createdb: true, createrole: true });
  assert.deepEqual(await testDbLogin(db, async () => 'f|f|f'), { state: 'ok', superuser: false, createdb: false, createrole: false });
  assert.equal((await testDbLogin(db, fails('FATAL:  password authentication failed for user "postgres"'))).state, 'refused');
  assert.equal((await testDbLogin(db, fails('connection to server at "127.0.0.1", port 5432 failed: Connection refused'))).state, 'unreachable');
  assert.equal((await testDbLogin(db, fails('spawn psql ENOENT'))).state, 'no-psql');
  assert.equal((await testDbLogin(db, fails('something odd'))).state, 'other');
});

test('the office’s words for a login that is the trouble: where, as whom, the password’s source, the machine ignored, only the Project Manager; never the password', () => {
  const refused: DbLogin = { state: 'refused', said: 'FATAL:  password authentication failed for user "postgres"' };
  const sources = { connections: /saved in 🔌 Connections › PostgreSQL/, env: /AGENT_OFFICE_LIVE_DB_PASSWORD in the office’s environment/, file: /live-app\.json in the office’s data folder/, default: /the built-in default/ } as const;
  for (const [source, re] of Object.entries(sources)) {
    const w = dbLoginWords(refused, { ...db, source: source as keyof typeof sources }) ?? '';
    assert.match(w, /^The office can’t log in to PostgreSQL at 127\.0\.0\.1:5432 as postgres/);
    assert.match(w, re);
    assert.match(w, /PGPASSWORD, pgpass\.conf and PATH don’t count/);
    assert.match(w, /Only the Project Manager can fix it, in 🔌 Connections › PostgreSQL/);
    assert.match(w, /don’t change the machine, log in to the database yourself or retry on a timer/);
    assert.ok(!w.includes(SECRET));
    assert.ok(w.length <= 600, `${w.length} characters`);
  }
  assert.match(dbLoginWords({ state: 'ok', superuser: false, createdb: false, createrole: false }, { ...db, user: 'mendix' }) ?? '', /as mendix, but that role can’t create the app’s database and role/);
  assert.equal(dbLoginWords({ state: 'ok', superuser: false, createdb: true, createrole: true }, db), undefined, 'CREATEDB and CREATEROLE are enough: mxcli’s own words stand');
  assert.match(dbLoginWords({ state: 'unreachable', said: 'timeout expired' }, { ...db, host: '::1' }) ?? '', /can’t reach PostgreSQL at \[::1\]:5432/);
});

test('diagnosis runs only for a failure at the database or one that says a login trouble', async () => {
  let asked = 0;
  const psql: Psql = async () => {
    asked++;
    throw new Error('psql: FATAL:  password authentication failed for user "postgres"');
  };
  assert.equal(await diagnoseDbFailure({ db, atDatabase: false, said: 'the build failed: CE1613', psql }), undefined);
  assert.equal(asked, 0);
  assert.match((await diagnoseDbFailure({ db, atDatabase: false, said: 'Error: ensuring database: no local PostgreSQL superuser available', psql })) ?? '', /can’t log in/);
  assert.match((await diagnoseDbFailure({ db, atDatabase: true, said: 'mxcli exited (code 1)', psql })) ?? '', /can’t log in/);
  assert.equal(asked, 2);
});

test('the words fit an agent’s app record: the rule whole even with the default password, a broken live-app.json and psql’s full message', () => {
  const psqlSaid = 'connection to server at "127.0.0.1", port 5432 failed: FATAL:  password authentication failed for user "postgres"';
  const broken = 'live-app.json isn’t valid JSON (Unexpected token } in JSON at position 41) (in C:\\office-data\\live-app.json): its settings are ignored';
  for (const [r, host] of [[{ state: 'refused', said: psqlSaid }, '127.0.0.1'], [{ state: 'unreachable', said: `could not translate host name "${'h'.repeat(60)}.example" to address: timeout expired` }, `${'h'.repeat(60)}.example`]] as [DbLogin, string][]) {
    const w = dbLoginWords(r, { ...db, host, source: 'default', fileProblem: broken }) ?? '';
    assert.ok(w.length <= WORDS_MAX, `${w.length} characters`);
    assert.ok(w.slice(0, WORDS_MAX).includes(ONLY_THE_PM), 'the rule is never cut');
    assert.ok(w.indexOf(ONLY_THE_PM) < w.indexOf('PostgreSQL said') || !w.includes('PostgreSQL said'), 'the rule before the details');
  }
});

test('when the office couldn’t test its login (no psql, an odd answer), mxcli’s own words stay: no “only the Project Manager”, no blocker', async () => {
  for (const said of ['spawn psql ENOENT', 'something odd']) {
    const psql: Psql = async () => {
      throw new Error(`psql: ${said}`);
    };
    assert.equal(dbLoginWords(await testDbLogin(db, psql), db), undefined);
    const found = await diagnoseDbLogin({ db, atDatabase: true, said: 'Error: database "app_x" is being accessed by other users\nmore log', psql });
    assert.ok(found);
    assert.match(found!.words, /^Error: database "app_x" is being accessed by other users \(The office couldn’t test its own login/);
    assert.doesNotMatch(found!.words, /Only the Project Manager|Say this once/);
    assert.ok(found!.words.length <= WORDS_MAX);
    assert.equal(loginError(found!.words, found!.login) instanceof Error, true);
  }
});

test('a start that failed with a login changed while it built says “start again” and raises nothing; the login in use still counts', () => {
  const old = { ...db, password: 'old-pw-1' };
  const err = loginError('The office can’t log in …', { state: 'refused', said: 'x' }, old);
  assert.equal(staleLoginError(err, old), err, 'the same login: the blocker stands');
  const stale = staleLoginError(err, { ...db, password: 'new-pw-2' }) as Error;
  assert.equal(stale.message, LOGIN_CHANGED);
  assert.equal((stale as { dbLogin?: boolean }).dbLogin, undefined, 'not a login failure: no blocker card');
  assert.ok(!JSON.stringify(err).includes('old-pw-1') && !Object.values(err).some((v) => v === 'old-pw-1'), 'the password tried is never a property');
  const plain = new Error('the build failed');
  assert.equal(staleLoginError(plain, db), plain);
});

test('the data-impact guard reads the live login at every use: a fixed password needs no office restart', () => {
  const dir = tmp();
  try {
    const f = path.join(dir, 'live-app.json');
    writeFileSync(f, JSON.stringify({ dbPassword: 'first-pw-1' }));
    const pg = livePg(dir);
    assert.equal(pg('shop', ENV_LIVE)?.password, 'first-pw-1');
    writeFileSync(f, JSON.stringify({ dbPassword: 'second-pw-2' }));
    assert.equal(pg('shop', ENV_LIVE)?.password, 'second-pw-2');
    useSavedDb(() => ({ password: 'saved-pw-3' }));
    assert.equal(pg('shop', ENV_LIVE)?.password, 'saved-pw-3', 'a save in Connections counts at once');
  } finally {
    useSavedDb(undefined);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the password is masked in logs; the known default and short passwords never mangle the rest', () => {
  assert.equal(maskPassword(`login with ${SECRET} failed`, SECRET), 'login with *** failed');
  assert.equal(maskPassword('user "postgres" refused', 'postgres'), 'user "postgres" refused', 'the published default isn’t a secret: user names stay readable');
  assert.equal(maskPassword('a password of a: was refused', 'a'), '*** password of ***: was refused');
  assert.equal(maskPassword('Ensuring database', 'a'), 'Ensuring database', 'a one-letter password isn’t masked inside words');
  assert.equal(maskPassword('x', undefined), 'x');
});

/** A machine for first-run's postgres row alone. */
const pgMachine = (over: Partial<CheckDeps>) => ({ db: () => ({ ...db, source: 'default' as const }), reach: async () => true, ...over }) as unknown as CheckDeps;

test('first-run’s postgres row logs in with the office’s credential: a port that answers isn’t enough', async () => {
  const su = await checkOne(pgMachine({ dbLogin: async () => ({ state: 'ok', superuser: true, createdb: true, createrole: true }) }), 'postgres');
  assert.deepEqual([su.status, su.text], ['ok', 'The office logs in on 127.0.0.1:5432 as postgres (superuser)']);
  const refused = await checkOne(pgMachine({ dbLogin: async () => ({ state: 'refused', said: 'password authentication failed' }) }), 'postgres');
  assert.equal(refused.status, 'warn', 'answers, but the office can’t log in: its own state');
  assert.match(refused.text, /PostgreSQL answers on 127\.0\.0\.1:5432, but the office can’t log in as postgres: the password is the built-in default/);
  assert.match(refused.fix ?? '', /Connections › PostgreSQL/);
  assert.match(refused.fix ?? '', /PGPASSWORD, pgpass\.conf and PATH don’t count/);
  assert.ok(!JSON.stringify(refused).includes(SECRET));
  const weak = await checkOne(pgMachine({ dbLogin: async () => ({ state: 'ok', superuser: false, createdb: false, createrole: false }) }), 'postgres');
  assert.equal(weak.status, 'warn');
  assert.match(weak.text, /can’t create the apps’ databases and roles/);
  const none = await checkOne(pgMachine({ reach: async () => false, dbLogin: async () => assert.fail('no login without a server') }), 'postgres');
  assert.equal(none.status, 'missing');
  const portOnly = await checkOne(pgMachine({ db: () => ({ host: '127.0.0.1', port: 5432 }) }), 'postgres');
  assert.deepEqual([portOnly.status, portOnly.text], ['ok', 'Something answers on 127.0.0.1:5432']);
});

test('the Playbook: a database or credential failure is the office’s, reported once; the machine is never changed for it', () => {
  const text = RUNTIME_RULE.join('\n');
  assert.match(text, /fails at the database or the PostgreSQL login is the office’s own configuration/);
  assert.match(text, /report the office’s words once/);
  assert.match(text, /Never change PATH, environment variables \(PGPASSWORD\), pgpass\.conf, psql shims or the office’s processes/);
  assert.match(text, /never log in to the database as a superuser/);
  assert.match(text, /never retry on a timer/);
});

test('the Live app tab reads its settings again: a password fixed in live-app.json needs no office restart', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const dir = tmp();
  const apps = new LiveApps({ cfg: { dataDir: dir }, floors: new Map(), toFloor: () => undefined } as never);
  try {
    assert.equal(apps.cfg.dbSource, 'default');
    writeFileSync(path.join(dir, 'live-app.json'), `${BOM}${JSON.stringify({ dbPassword: SECRET })}`, 'utf8');
    t.mock.timers.tick(5_000);
    assert.equal(apps.cfg.db.password, SECRET);
    assert.equal(apps.cfg.dbSource, 'file');
  } finally {
    await apps.shutdown();
    rmSync(dir, { recursive: true, force: true });
  }
});
