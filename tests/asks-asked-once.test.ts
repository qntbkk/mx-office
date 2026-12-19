// Ask once and the card remembers it (server/asks/service.ts, shared/asks.ts): Ask the lead (or Discuss)
// on a surfaced item sends one message; pressed again while the item is unchanged nothing more is sent and
// the toast says whom and when; the row says "Asked Ada at 12:00 UTC: waiting for their answer" instead of
// the button; it survives a restart, and the item changing (or a day passing) offers the button again.
// Neutral names, synthetic items.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AsksService, type AsksDeps, type AsksFloor } from '../src/server/asks/service.js';
import { ASK_AGAIN_MS, askNeeds, type AskItem } from '../src/shared/asks.js';

const T0 = Date.parse('2026-11-02T12:00:00Z');

function gateItem(text = 'Commit abc1234 reached main without a pull request'): AskItem {
  return { id: 'gate-push-abc1234', kind: 'gate', text, level: 'info', lines: ['abc1234 Add the export page'], acts: [{ act: 'ask-lead', label: 'Ask Ada about it' }, { act: 'seen', label: 'Hide' }] };
}

function setup(dataDir = mkdtempSync(path.join(os.tmpdir(), 'asks-once-'))) {
  const told: string[] = [];
  const audits: { action: string; details?: unknown }[] = [];
  const at = { now: T0 };
  const items = { gate: [gateItem()] };
  const floor: AsksFloor = { id: 'f1', name: 'p', dir: mkdtempSync(path.join(os.tmpdir(), 'asks-once-f-')), people: () => [] };
  let hold: Promise<void> | undefined;
  const deps: AsksDeps = {
    dataDir,
    floors: () => [floor],
    now: () => at.now,
    writerOf: () => undefined,
    escalations: () => [],
    raise: () => {},
    continueAsk: () => {},
    markGone: () => {},
    detectInput: async () => ({ gate: items.gate, lead: 'Ada' }),
    lead: () => ({ name: 'Ada' }),
    tell: async (_f, text) => {
      if (hold) await hold;
      told.push(text);
      return undefined;
    },
    record: (e) => void audits.push({ action: e.action, details: e.details }),
  };
  const svc = new AsksService(deps);
  return { svc, floor, told, audits, at, items, dataDir, deps, holdTell: (p: Promise<void> | undefined) => (hold = p) };
}

test('asks-once: Ask the lead sends one message; pressed again unchanged it sends nothing and says whom and when', async () => {
  const t = setup();
  await t.svc.look(t.floor, 'test');
  const id = (await t.svc.view(t.floor, true)).items[0].id;
  assert.deepEqual(await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' }), { said: 'Asked Ada about it, after their turn' });
  assert.equal(t.told.length, 1);
  t.at.now += 60_000;
  assert.deepEqual(await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' }), { said: 'Already asked Ada at 12:00 UTC: waiting for their answer' });
  assert.equal(await t.svc.act(t.floor, id, 'ask-lead', { by: 'Keith' }), undefined, 'not an error: nothing to do');
  assert.equal(t.told.length, 1, 'no second message, so no second task for the lead');
  assert.deepEqual(t.audits.map((a) => a.action), ['asks.ask-lead']);
  // The view says who was asked; the row shows it instead of the button (Hide is left).
  const v = await t.svc.view(t.floor, true);
  assert.deepEqual(v.items[0].asked, { act: 'ask-lead', lead: 'Ada', by: 'Keith', at: T0 });
  const [row] = askNeeds({ floor: 'f1', items: v.items }, 'f1');
  assert.match(row.text, /· Asked Ada at 12:00 UTC: waiting for their answer$/);
  assert.equal(row.action, 'Hide');
  assert.equal(row.alt, undefined);
});

test('asks-once: two presses at once (the second while the first is being sent) send one message', async () => {
  const t = setup();
  await t.svc.look(t.floor, 'test');
  const id = (await t.svc.view(t.floor, true)).items[0].id;
  let release!: () => void;
  t.holdTell(new Promise<void>((r) => (release = r)));
  const first = t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' });
  const second = await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' });
  assert.match(second.said ?? '', /^Already asked Ada at/);
  release();
  assert.equal((await first).said, 'Asked Ada about it, after their turn');
  assert.equal(t.told.length, 1);
});

test('asks-once: a failed tell keeps nothing, so the button works again', async () => {
  const t = setup();
  t.deps.tell = () => 'Ada is not at work';
  await t.svc.look(t.floor, 'test');
  const id = (await t.svc.view(t.floor, true)).items[0].id;
  assert.deepEqual(await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' }), { error: 'Ada is not at work' });
  assert.equal((await t.svc.view(t.floor, true)).items[0].asked, undefined);
});

test('asks-once: what was asked survives a restart; the item changing or going forgets it', async () => {
  const t = setup();
  await t.svc.look(t.floor, 'test');
  const id = (await t.svc.view(t.floor, true)).items[0].id;
  await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' });
  // A new service on the same data folder: the office restarted.
  const again = setup(t.dataDir);
  await again.svc.look(again.floor, 'after a restart');
  assert.equal((await again.svc.view(again.floor, true)).items[0].asked?.lead, 'Ada');
  assert.match((await again.svc.press(again.floor, id, 'ask-lead', { by: 'Keith' })).said ?? '', /^Already asked Ada/);
  assert.equal(again.told.length, 0);
  // The same item with other words is a new question: the button is back and it sends.
  again.items.gate = [gateItem('Commit abc1234 reached main without a pull request (and was force-pushed)')];
  await again.svc.look(again.floor, 'changed');
  const v = await again.svc.view(again.floor, true);
  assert.equal(v.items[0].asked, undefined);
  assert.equal(askNeeds({ floor: 'f1', items: v.items }, 'f1')[0].action, 'Ask Ada about it');
  assert.equal((await again.svc.press(again.floor, id, 'ask-lead', { by: 'Keith' })).said, 'Asked Ada about it, after their turn');
  assert.equal(again.told.length, 1);
  // Gone from the look: forgotten, so it starts afresh if it ever comes back.
  again.items.gate = [];
  await again.svc.look(again.floor, 'gone');
  again.items.gate = [gateItem('Commit abc1234 reached main without a pull request (and was force-pushed)')];
  await again.svc.look(again.floor, 'back');
  assert.equal((await again.svc.view(again.floor, true)).items[0].asked, undefined);
});

test('asks-once: after a day unchanged, the row offers "Ask Ada again", which sends once more', async () => {
  const t = setup();
  await t.svc.look(t.floor, 'test');
  const id = (await t.svc.view(t.floor, true)).items[0].id;
  await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' });
  t.at.now += ASK_AGAIN_MS;
  const v = await t.svc.view(t.floor, true);
  assert.equal(v.items[0].asked?.again, true);
  const [row] = askNeeds({ floor: 'f1', items: v.items }, 'f1');
  assert.equal(row.action, 'Ask Ada again');
  assert.deepEqual(row.target, { to: 'ask', id, act: 'ask-lead' });
  assert.equal((await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' })).said, 'Asked Ada about it, after their turn');
  assert.equal(t.told.length, 2);
  assert.deepEqual(t.audits.map((a) => (a.details as { again?: boolean } | undefined)?.again ?? false), [false, true]);
  // And remembered from then on.
  assert.match((await t.svc.press(t.floor, id, 'ask-lead', { by: 'Keith' })).said ?? '', /^Already asked Ada at/);
});

test('asks-once: Discuss is remembered too, and Agree stays a button beside it', async () => {
  const t = setup();
  const consent: AskItem = { id: 'consent-1', kind: 'assumption', text: '1 assumption made without your consent: Stage 2: retention period', level: 'warn', lines: ['Stage 2: retention period'], acts: [{ act: 'agree', label: 'Agree' }, { act: 'discuss', label: 'Discuss' }] };
  t.items.gate = [consent];
  await t.svc.look(t.floor, 'test');
  assert.equal((await t.svc.press(t.floor, 'consent-1', 'discuss', { by: 'Keith' })).said, 'Asked Ada to raise it with you, after their turn');
  assert.match((await t.svc.press(t.floor, 'consent-1', 'discuss', { by: 'Keith' })).said ?? '', /^Already asked Ada/);
  assert.equal(t.told.length, 1);
  const [row] = askNeeds({ floor: 'f1', items: (await t.svc.view(t.floor, true)).items }, 'f1');
  assert.deepEqual([row.action, row.alt?.action], ['Agree', undefined]);
  assert.equal(row.level, 'warn');
});
