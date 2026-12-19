// The Needs you card's notice for a proposal's issue whose outcome the office couldn't establish
// (client/ui/dispatch/card.ts), drawn on a stand-in DOM (tests/support/fakedom.ts): on GitHub, Check GitHub /
// Create it / It exists: link #… with the search-lag footer, and no Abandon (the issue is the only hand-over); on a
// project that isn't on GitHub, no issue is needed: Record as task (no issue), which hands the work to the Lead, and
// Abandon, which hands nothing over, only: no search, no issue number, no GitHub wording.
// The buttons post the existing actions (create-issue, abandon), seen through a fake fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, type FakeEl } from './support/fakedom.js';
import type { DispatchRecord, DispatchView } from '../src/shared/dispatch.js';

installFakeDom();
const toasts = document.createElement('div');
toasts.id = 'toasts';
document.body.append(toasts);
const made = document.createElement;
document.createElement = ((t: string) => Object.assign(made(t), { style: {} })) as typeof document.createElement;
const posted: Record<string, unknown>[] = [];
Object.assign(globalThis, {
  requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
  fetch: async (_url: string, init?: { body?: string }) => (posted.push(JSON.parse(init?.body ?? '{}')), { ok: true, json: async () => ({}) }),
});
const { dispatchNotices, OFF_GITHUB_TITLE } = await import('../src/client/ui/dispatch/card.js');
const { setDispatchView } = await import('../src/client/ui/dispatch/feed.js');

const rec = (o: Partial<DispatchRecord> = {}): DispatchRecord => ({
  id: 'dsp_1',
  decision: 'proposal:p1',
  answerRev: 1,
  payload: 'Add CSV export\n\noffice-proposal: p1 rev 1',
  marker: 'office-proposal: p1 rev 1',
  channel: 'github-issue',
  state: 'outcome-unknown',
  proposalId: 'p1',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  history: [{ state: 'outcome-unknown', at: Date.now(), note: 'gh said: HTTP 502 (the issue may or may not exist)' }],
  ...o,
});

/** The card for `floor` as an admin sees it. */
function card(floor: string, v: Omit<DispatchView, 'floor'>): FakeEl {
  setDispatchView({ floor, ...v });
  const n = dispatchNotices();
  n.update(floor, true, () => {});
  return n.el as unknown as FakeEl;
}
const buttons = (el: FakeEl) => el.querySelectorAll('button').map((b) => b.textContent);

test('on GitHub: Check GitHub, Create it and It exists: link #…, with the search-lag footer, and no Abandon', () => {
  const el = card('gh', { admin: true, unsettled: [rec()] });
  assert.deepEqual(buttons(el), ['Check GitHub', 'Create it', 'It exists: link']);
  assert.equal(el.querySelectorAll('input.pt-dsp-num').length, 1);
  assert.match(el.textContent, /The issue may or may not have been created\./);
  assert.match(el.textContent, /GitHub's search can lag/);
});

test('off GitHub: no issue is needed; Record as task (no issue) and Abandon, nothing else, no GitHub wording', async () => {
  const el = card('ts', { admin: true, offGitHub: true, unsettled: [rec({ history: [{ state: 'outcome-unknown', at: Date.now(), note: 'gh said: Not on GitHub: issues, pull requests and PR checks are unavailable for this project (the issue may or may not exist)' }] })] });
  assert.deepEqual(buttons(el), ['Record as task (no issue)', 'Abandon']);
  assert.equal(el.querySelectorAll('input').length, 0, 'no issue number to type');
  assert.equal(el.querySelector('b.pt-esc-t')?.textContent, OFF_GITHUB_TITLE);
  assert.equal(OFF_GITHUB_TITLE, "Approved: this project isn't on GitHub, so no issue is needed");
  assert.equal(el.querySelector('article')?.getAttribute('aria-label'), OFF_GITHUB_TITLE);
  assert.doesNotMatch(el.textContent, /Check GitHub|search can lag|may or may not/);
  assert.ok(el.querySelector('button.primary')?.textContent === 'Record as task (no issue)', 'the way out is the primary button');
  // What each does to the Lead is said: Record as task hands the work over, Abandon hands nothing over.
  const tips = el.querySelectorAll('button').map((b) => b.getAttribute('title') ?? '');
  assert.match(tips[0], /the Lead is handed the work/);
  assert.match(tips[1], /without handing the work to anyone/);
  // Each posts the action the server already knows: Create it (settles with no issue there), and Abandon.
  for (const [i, action] of ['create-issue', 'abandon'].entries()) {
    el.querySelectorAll('button')[i].click();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(posted.at(-1), { floor: 'ts', id: 'dsp_1', action });
  }
  // A typed answer's card off GitHub is as it always was.
  const typed = card('ts2', { admin: true, offGitHub: true, unsettled: [rec({ id: 'dsp_2', channel: 'type', decision: 'esc:e1', workerName: 'Ada', workerId: 'w1' })] });
  assert.deepEqual(buttons(typed), ["Open Ada's terminal", 'Send again', 'It went through', 'Abandon']);
});
