// The setup panel's 🩺 Machine check and 🧰 Remembered tools (client/ui/setup-machine.ts, ui/setup-tools.ts): the board
// redraws the panel on every store event, so each section is one element kept across redraws, and a confirm opened from
// one of its buttons gives focus back to the button on the page when it closes, even when the list was drawn anew
// meanwhile. Once the setup is done (or on a project that isn't a toolkit one) the panel keeps just these two, while they
// have something to say. On a stand-in for the DOM (tests/support/fakedom.ts) and a stand-in fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom, fakeDocument, FakeEl } from './support/fakedom.js';
import type { MachineView } from '../src/shared/project-preflight.js';
import type { ToolMemoryView } from '../src/shared/tool-memory.js';

installFakeDom();
const root = new FakeEl('div');
root.id = 'modal-root';
fakeDocument.body.append(root);
const keys: ((e: unknown) => void)[] = [];
Object.assign(globalThis, {
  addEventListener: (t: string, fn: (e: unknown) => void) => void (t === 'keydown' && keys.push(fn)),
  removeEventListener: (t: string, fn: (e: unknown) => void) => void (t === 'keydown' && keys.splice(keys.indexOf(fn) >>> 0, 1)),
  CSS: { escape: (s: string) => s.replace(/["\\]/g, '\\$&') },
});

let machine: MachineView = { running: false };
let tools: ToolMemoryView = { entries: [], cacheBytes: 0, maxBytes: 2 ** 31 };
Object.assign(globalThis, {
  fetch: async (url: string) => {
    const u = new URL(url, 'http://office');
    const body = u.pathname.startsWith('/api/project-preflight') ? machine : u.pathname.startsWith('/api/tool-memory') ? tools : {};
    return { ok: true, status: 200, json: async () => body };
  },
});

const { machineSection, forgetMachineSection } = await import('../src/client/ui/setup-machine.js');
const { toolsSection, forgetToolsSection } = await import('../src/client/ui/setup-tools.js');
const settle = () => new Promise((r) => setTimeout(r, 5));
const row = (status: 'ok' | 'warn' | 'fail') => ({ id: 'postgres', label: 'PostgreSQL', status, text: 'x' });

test('the machine check is one element per floor across redraws; quiet, it shows only while something is red or warns, or the stage is unknown', async () => {
  forgetMachineSection('shop');
  machine = { running: false, last: { at: 1, ms: 1, why: 'hire', toolkit: false, rows: [row('ok')] } };
  const a = machineSection('shop', true, { quiet: true }) as unknown as FakeEl;
  await settle();
  assert.equal(machineSection('shop', true, { quiet: true }), a, 'the same element: a redraw moves it, never rebuilds it');
  assert.equal(a.hidden, true, 'all green after the setup: nothing to say');
  assert.equal((machineSection('shop', true, { quiet: true, force: true }) as unknown as FakeEl).hidden, false, 'the stage is unknown: shown (the card points here)');
  forgetMachineSection('shop');
  machine = { running: false, last: { at: 1, ms: 1, why: 'hire', toolkit: false, rows: [row('fail')] } };
  const red = machineSection('shop', true, { quiet: true }) as unknown as FakeEl;
  await settle();
  assert.equal(red.hidden, false, 'a red row holds hiring: shown, with its rows');
  assert.ok(red.querySelector('.mc-row'));
  assert.equal((machineSection('shop', true) as unknown as FakeEl).hidden, false, 'the full setup panel always shows it');
  forgetMachineSection('shop');
});

test('Forget’s confirm gives focus back to the Forget button on the page, even after the list was drawn anew; quiet, the section shows only with something remembered', async () => {
  forgetToolsSection();
  tools = { entries: [], cacheBytes: 0, maxBytes: 2 ** 31 };
  const quiet = toolsSection(true, true) as unknown as FakeEl;
  await settle();
  assert.equal(quiet.hidden, true, 'nothing remembered: hidden after the setup');
  forgetToolsSection();
  tools = { entries: [{ key: 'pip:a@1', name: 'a', version: '1', kind: 'pip', project: { id: 'shop', name: 'shop' }, by: 'Ava', at: 1, projects: ['shop'], lastAt: 1, uses: 0, present: true }], cacheBytes: 0, maxBytes: 2 ** 31 };
  const el = toolsSection(true) as unknown as FakeEl;
  fakeDocument.body.append(el);
  await settle();
  assert.equal(toolsSection(true), el, 'one element across the panel’s redraws');
  /** The list drawn anew while the confirm is open: the button it was opened from is replaced by a new one. */
  const redraw = (old: FakeEl) => {
    const fresh = new FakeEl('button');
    fresh.className = 'btn tm-forget';
    fresh.setAttribute('data-key', 'pip:a@1');
    old.parentNode!.insertBefore(fresh, old);
    old.remove();
    return fresh;
  };
  const first = el.querySelector('.tm-forget')!;
  first.click();
  assert.ok(root.querySelector('.modal'), 'the confirm is open');
  const again = redraw(first);
  assert.equal(first.isConnected, false);
  // ✕ (the modal's top-right close) closes it: focus lands on the Forget button that is on the page now.
  root.querySelector('.close')!.click();
  assert.equal(root.querySelector('.modal'), null);
  assert.equal(fakeDocument.activeElement, again);
  fakeDocument.body.removeChild(el);
  // Esc does the same (a fresh section, its own Forget button).
  forgetToolsSection();
  const el2 = toolsSection(true) as unknown as FakeEl;
  fakeDocument.body.append(el2);
  await settle();
  const btn = el2.querySelector('.tm-forget')!;
  btn.click();
  const third = redraw(btn);
  keys[keys.length - 1]({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(root.querySelector('.modal'), null);
  assert.equal(fakeDocument.activeElement, third);
  fakeDocument.body.removeChild(el2);
  forgetToolsSection();
});
