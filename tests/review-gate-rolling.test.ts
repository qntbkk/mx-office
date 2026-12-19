// The review gate off GitHub (review-gate/rolling.ts, asks/detect.ts): every unreviewed first-parent commit folds into
// one rolling card per project instead of a card each; force pushes stay cards of their own; Acknowledge all reaches
// the gate through the asks service's seen seam; what the card asks the lead never mentions a pull request but asks
// for a "Review:" entry and the merge command. Projects on GitHub are unchanged. Neutral names, synthetic events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEEP, pushItem, type PushEvent } from '../src/server/review-gate/pushes.js';
import { pushCards, rollingItem } from '../src/server/review-gate/rolling.js';
import { actMessage } from '../src/server/asks/detect.js';
import { AsksService, type AsksDeps, type AsksFloor } from '../src/server/asks/service.js';
import type { AskItem } from '../src/shared/asks.js';

const sha = (n: number) => `${String(n).padStart(2, '0')}abcdef${'0'.repeat(30)}`.slice(0, 40);
const direct = (n: number): PushEvent => ({ kind: 'direct', sha: sha(n), branch: 'main', author: 'Ben (Mx Office Lead Developer) <b@agents.mx-office.local>', committer: 'Mx Office <office@agents.mx-office.local>', subject: `Merge change ${n}`, at: 1_000 * n });
const force: PushEvent = { kind: 'force', sha: sha(90), was: sha(91), branch: 'main', author: 'Ben', committer: 'Mx Office', subject: 'Rewrite', at: 5 };

test('rolling: off GitHub, N unreviewed commits are one card; on GitHub one card each, unchanged', () => {
  const events = [direct(1), direct(2), direct(3), force];
  const off = pushCards({ events }, 'Ada', true);
  assert.deepEqual(off.map((c) => c.id), [`gate-force-${sha(91).slice(0, 7)}-${sha(90).slice(0, 7)}`, `gate-pushes-${sha(1).slice(0, 7)}-${sha(3).slice(0, 7)}`]);
  const card = off[1];
  assert.equal(card.text, `3 commits reached main without review since ${sha(1).slice(0, 7)}`);
  assert.equal(card.since, 1_000);
  assert.equal(card.level, 'info');
  assert.deepEqual(card.acts, [{ act: 'ask-lead', label: 'Ask Ada about it' }, { act: 'seen', label: 'Acknowledge all' }]);
  assert.ok(off.every((c) => c.offGitHub), 'every card of a project off GitHub says so');
  assert.doesNotMatch(off.map((c) => [c.text, ...(c.lines ?? [])].join(' ')).join(' '), /pull request|history on GitHub/);
  // Newest first, by name.
  assert.match(card.lines![0], /Merge change 3/);
  // On GitHub: one card per commit, as before, nothing marked.
  const gh = pushCards({ events }, 'Ada', false);
  assert.deepEqual(gh, events.map((e) => pushItem(e, 'Ada')));
  assert.equal(gh.filter((c) => c.id.startsWith('gate-push-')).length, 3);
  assert.ok(gh.every((c) => !c.offGitHub));
  assert.match(gh[0].text, /without a pull request/);
});

test('rolling: acknowledged commits drop out; a full kept list says "at least"; many commits are counted, the newest named', () => {
  const events = [direct(1), direct(2), direct(3)];
  assert.equal(rollingItem({ events, acked: [sha(1), sha(2), sha(3)] }), undefined);
  const rest = rollingItem({ events, acked: [sha(1)] })!;
  assert.equal(rest.id, `gate-pushes-${sha(2).slice(0, 7)}-${sha(3).slice(0, 7)}`);
  assert.match(rest.text, /^2 commits /);
  assert.deepEqual(rest.acts.map((a) => a.act), ['seen'], 'no lead: Acknowledge all alone');
  const full = Array.from({ length: KEEP }, (_, i) => direct(i + 1));
  const big = rollingItem({ events: full }, 'Ada')!;
  assert.match(big.text, new RegExp(`^${KEEP}\\+ commits reached main`));
  assert.equal(big.lines!.filter((l) => /Merge change/.test(l)).length, 8);
  assert.match(big.lines!.join('\n'), new RegExp(`…and ${KEEP - 8} commits before them`));
});

test('rolling: the ask off GitHub wants a Review: entry and office-workers merge, never a pull request; GitHub asks unchanged', () => {
  const card = rollingItem({ events: [direct(1), direct(2)] }, 'Ada')!;
  const off = actMessage('ask-lead', card, 'Pat')!;
  assert.match(off, /^The Project Manager asks about this \(the office's review gate\): 2 commits reached main without review/);
  assert.match(off, /"Review:" entry in your team journal/);
  assert.match(off, /office-workers merge <branch> --review/);
  assert.doesNotMatch(off, /pull request|\bPR\b/);
  const gh = actMessage('ask-lead', pushItem(direct(1), 'Ada'), 'Pat')!;
  assert.match(gh, /a "Review:" comment on the PR/);
  // Any gate card of a project off GitHub (force, unknown, lint, waivers) asks the same way.
  const forced = actMessage('ask-lead', { ...pushItem(force, 'Ada', true) }, 'Pat')!;
  assert.doesNotMatch(forced, /pull request|\bPR\b/);
});

test('rolling: Acknowledge all goes through the asks service to the feature that made the card, and says what it did', async () => {
  const card: AskItem = rollingItem({ events: [direct(1), direct(2)] }, 'Ada')!;
  const seen: string[] = [];
  const audits: { action: string; details?: unknown }[] = [];
  const floor: AsksFloor = { id: 'f1', name: 'p', dir: mkdtempSync(path.join(os.tmpdir(), 'rolling-f-')), people: () => [] };
  const deps: AsksDeps = {
    dataDir: mkdtempSync(path.join(os.tmpdir(), 'rolling-')),
    floors: () => [floor],
    now: () => 1,
    writerOf: () => undefined,
    escalations: () => [],
    raise: () => {},
    continueAsk: () => {},
    markGone: () => {},
    detectInput: async () => ({ gate: [card, pushItem(direct(9), 'Ada')], lead: 'Ada' }),
    lead: () => ({ name: 'Ada' }),
    tell: async () => undefined,
    record: (e) => void audits.push({ action: e.action, details: e.details }),
    seen: async (_f, it) => (seen.push(it.id), it.id.startsWith('gate-pushes-') ? 'Acknowledged 2 commits' : undefined),
  };
  const svc = new AsksService(deps);
  await svc.look(floor, 'test');
  assert.deepEqual(await svc.press(floor, card.id, 'seen', { by: 'Pat' }), { said: 'Acknowledged 2 commits' });
  assert.deepEqual(await svc.press(floor, `gate-push-${sha(9).slice(0, 7)}`, 'seen', { by: 'Pat' }), { said: 'Hidden until it changes' });
  assert.deepEqual(seen, [card.id, `gate-push-${sha(9).slice(0, 7)}`]);
  assert.deepEqual(audits.map((a) => a.details), [{ said: 'Acknowledged 2 commits' }, undefined]);
  assert.equal((await svc.view(floor, true)).items.length, 0);
});
