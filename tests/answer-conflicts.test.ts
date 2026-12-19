// One answer, several escalations (shared/decisions/contradict.ts): a card that folds other escalations
// answers them all with the same words, so before it goes the page warns when the answer contradicts one
// of them: another of the card's options than the one picked, or a "not now" beside a go-ahead. The same
// option matcher folds a reply's items into the escalation that offers them (roster/reply-asks.ts).
// Neutral examples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answerConflicts, putsOff, repeatsOption, sameOption } from '../src/shared/decisions/contradict.js';

const OPTIONS = ['Approve: add the one-file launcher shim', 'No shim: I will end the two stuck processes and restart the service', 'Not now (tell me when)'];

test('answer-conflicts: an item repeats an option in other words, brackets out and plurals as one; a different ask does not', () => {
  assert.ok(repeatsOption(OPTIONS[0], 'Approve the one-file launcher shim: it needs no restart'));
  assert.ok(repeatsOption(OPTIONS[1], 'End the two stuck process and restart the service'));
  assert.ok(repeatsOption(OPTIONS[2], 'Not now'));
  assert.ok(!repeatsOption(OPTIONS[0], 'Pick the archive period for the audit log'));
  // Too few words to say on their own.
  assert.ok(!repeatsOption('Approve it', 'Approve the data model'));
  // Most of the words shared is not the same ask: the opposite step, or the same step somewhere else.
  assert.ok(!repeatsOption('Approve the shim for the export module', 'Remove the shim from the export module'));
  assert.ok(!repeatsOption('Run the migration on the test database', 'Run the migration on the production database'));
  assert.ok(!repeatsOption('Approve the shim for the database connector', 'Approve the database connector upgrade to v5'));
  assert.ok(sameOption('Not now (tell me when)', 'Not now.'));
  assert.ok(!sameOption('Approve: add the one-file launcher shim', 'Approve the one-file launcher shim'));
  assert.ok(putsOff('Not now'));
  assert.ok(putsOff('Go with: Not now (tell me when)'));
  assert.ok(!putsOff('Approve the shim now'));
});

test('answer-conflicts: picking the shim contradicts the restart and "Not now" folded in, not the shim repeated', () => {
  const others = ['Approve the one-file launcher shim: it needs no restart', 'End the two stuck processes and restart the service', 'Not now', 'Merge PR #12'];
  assert.deepEqual(answerConflicts({ verdict: 'reply', text: `Go with: ${OPTIONS[0]}` }, OPTIONS, others), ['End the two stuck processes and restart the service', 'Not now']);
  // Picking "Not now" contradicts the go-aheads among the options, and not "Not now" itself.
  assert.deepEqual(answerConflicts({ verdict: 'reply', text: `Go with: ${OPTIONS[2]}` }, OPTIONS, others), ['Approve the one-file launcher shim: it needs no restart', 'End the two stuck processes and restart the service']);
});

test('answer-conflicts: an opposite ask is never taken for the option picked, and the other option is told', () => {
  const options = ['Approve the shim for the export module', 'Keep the export module as it is'];
  assert.deepEqual(answerConflicts({ verdict: 'reply', text: `Go with: ${options[0]}` }, options, ['Remove the shim from the export module', 'Keep the export module as it is: no change']), ['Keep the export module as it is: no change']);
});

test('answer-conflicts: an approval beside a "not now" is told; a rejection, your own words or unrelated items are not', () => {
  assert.deepEqual(answerConflicts({ verdict: 'approve', text: '' }, [], ['Approve the shim for the database tool', 'Not now']), ['Not now']);
  assert.deepEqual(answerConflicts({ verdict: 'reject', text: 'No' }, OPTIONS, ['Not now', 'End the two stuck processes and restart the service']), []);
  assert.deepEqual(answerConflicts({ verdict: 'reply', text: 'Use the shim for now, we restart on Friday' }, OPTIONS, ['End the two stuck processes and restart the service']), []);
  assert.deepEqual(answerConflicts({ verdict: 'reply', text: `Go with: ${OPTIONS[0]}` }, OPTIONS, ['Merge PR #12', 'Sign off Stage 4']), []);
});
