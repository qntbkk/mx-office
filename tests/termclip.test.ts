import test from 'node:test';
import assert from 'node:assert/strict';
import type { Terminal } from '@xterm/xterm';
import { clipKey, terminalClipKey, type ClipKeyEvent } from '../src/client/ui/termclip.js';

const key = (k: string, mods: Partial<Omit<ClipKeyEvent, 'key'>> = {}): ClipKeyEvent => ({
  type: 'keydown',
  key: k,
  code: /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  isComposing: false,
  ...mods,
});
const off = { hasSelection: false, mac: false };
const sel = { hasSelection: true, mac: false };

test('Ctrl+C copies a selection, and interrupts (^C) with nothing selected', () => {
  assert.equal(clipKey(key('c', { ctrlKey: true }), sel), 'copy');
  assert.equal(clipKey(key('c', { ctrlKey: true }), off), 'interrupt');
  assert.equal(clipKey(key('C', { ctrlKey: true }), sel), 'copy', 'Caps Lock on');
});

test('Ctrl+Shift+C and Ctrl+Insert copy; Ctrl+Insert with nothing selected is left to the browser', () => {
  assert.equal(clipKey(key('C', { ctrlKey: true, shiftKey: true }), sel), 'copy');
  assert.equal(clipKey(key('C', { ctrlKey: true, shiftKey: true }), off), 'copy', 'never the inspector');
  assert.equal(clipKey(key('Insert', { ctrlKey: true }), sel), 'copy');
  assert.equal(clipKey(key('Insert', { ctrlKey: true }), off), undefined);
});

test('Ctrl+V, Ctrl+Shift+V and Shift+Insert paste, selection or not', () => {
  for (const s of [off, sel]) {
    assert.equal(clipKey(key('v', { ctrlKey: true }), s), 'paste');
    assert.equal(clipKey(key('V', { ctrlKey: true, shiftKey: true }), s), 'paste');
    assert.equal(clipKey(key('Insert', { shiftKey: true }), s), 'paste');
  }
});

test('the letters count by their place on a keyboard that types no ASCII letter there', () => {
  assert.equal(clipKey(key('с', { code: 'KeyC', ctrlKey: true }), sel), 'copy', 'Cyrillic es');
  assert.equal(clipKey(key('м', { code: 'KeyV', ctrlKey: true }), off), 'paste', 'Cyrillic em');
  assert.equal(clipKey(key('j', { code: 'KeyC', ctrlKey: true }), sel), undefined, 'Dvorak: the C key types j');
  assert.equal(clipKey(key('c', { code: 'KeyI', ctrlKey: true }), sel), 'copy', 'Dvorak: c is where I is');
});

test('nothing changes on a Mac, where ⌘C / ⌘V copy and paste and Ctrl+C interrupts', () => {
  for (const hasSelection of [true, false]) {
    const mac = { hasSelection, mac: true };
    assert.equal(clipKey(key('c', { ctrlKey: true }), mac), undefined);
    assert.equal(clipKey(key('v', { ctrlKey: true }), mac), undefined);
    assert.equal(clipKey(key('c', { metaKey: true }), mac), undefined);
    assert.equal(clipKey(key('Insert', { shiftKey: true }), mac), undefined);
  }
});

test('only a plain keydown counts: not the keyup or keypress, an IME composing, AltGr, Alt or the Windows key', () => {
  assert.equal(clipKey(key('c', { ctrlKey: true, type: 'keyup' }), sel), undefined);
  assert.equal(clipKey(key('v', { ctrlKey: true, type: 'keypress' }), sel), undefined);
  assert.equal(clipKey(key('v', { ctrlKey: true, isComposing: true }), sel), undefined);
  assert.equal(clipKey(key('c', { ctrlKey: true, altKey: true }), sel), undefined, 'AltGr is Ctrl+Alt on Windows');
  assert.equal(clipKey(key('v', { ctrlKey: true, metaKey: true }), sel), undefined);
  assert.equal(clipKey(key('Insert', { ctrlKey: true, shiftKey: true }), sel), undefined);
});

test('other keys are left alone: Ctrl+Space, Ctrl+[, Ctrl+], a plain c, other Ctrl letters', () => {
  for (const s of [off, sel]) {
    assert.equal(clipKey(key(' ', { code: 'Space', ctrlKey: true }), s), undefined);
    assert.equal(clipKey(key('[', { code: 'BracketLeft', ctrlKey: true }), s), undefined);
    assert.equal(clipKey(key(']', { code: 'BracketRight', ctrlKey: true }), s), undefined);
    assert.equal(clipKey(key('c'), s), undefined);
    assert.equal(clipKey(key('v', { shiftKey: true }), s), undefined);
    assert.equal(clipKey(key('Insert'), s), undefined);
    for (const k of ['a', 'd', 'l', 'r', 'z', 'x']) assert.equal(clipKey(key(k, { ctrlKey: true }), s), undefined);
  }
});

/** A terminal and a keydown that record what the handler did with them. */
function fake(selection: string, ev: ClipKeyEvent) {
  const did: string[] = [];
  let text = selection;
  const term = {
    hasSelection: () => text !== '',
    getSelection: () => text,
    clearSelection: () => (did.push('clear'), (text = '')),
    textarea: undefined,
  } as unknown as Terminal;
  const e = { ...ev, preventDefault: () => did.push('preventDefault'), stopPropagation: () => did.push('stopPropagation') } as unknown as KeyboardEvent;
  return { term, e, did };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('Ctrl+C with a selection goes to the browser to copy, and the selection clears only after', async () => {
  const { term, e, did } = fake('npm test', key('c', { ctrlKey: true }));
  assert.equal(terminalClipKey(term, e, { mac: false }), true);
  assert.deepEqual(did, ['stopPropagation'], 'no preventDefault, so the browser fires copy, which reads the selection');
  await tick();
  assert.deepEqual(did, ['stopPropagation', 'clear']);
});

test('Ctrl+C with nothing selected goes on to xterm, which sends ^C', () => {
  const { term, e, did } = fake('', key('c', { ctrlKey: true }));
  assert.equal(terminalClipKey(term, e, { mac: false }), false);
  assert.equal(terminalClipKey(term, e, { mac: false, readOnly: true }), false);
  assert.deepEqual(did, []);
});

test('Ctrl+V goes to the browser to paste; a read-only terminal leaves it to xterm', () => {
  const a = fake('', key('v', { ctrlKey: true }));
  assert.equal(terminalClipKey(a.term, a.e, { mac: false }), true);
  assert.deepEqual(a.did, ['stopPropagation'], 'no preventDefault, so the browser fires paste');
  const b = fake('', key('v', { ctrlKey: true }));
  assert.equal(terminalClipKey(b.term, b.e, { mac: false, readOnly: true }), false);
  assert.deepEqual(b.did, []);
});

test('a read-only terminal still copies with Ctrl+C', () => {
  const { term, e } = fake('a line', key('c', { ctrlKey: true }));
  assert.equal(terminalClipKey(term, e, { mac: false, readOnly: true }), true);
});

test('Ctrl+Shift+C is kept from the inspector and copies the selection itself', async (t) => {
  const g = globalThis as Record<string, unknown>;
  const was = { isSecureContext: g.isSecureContext, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  const written: string[] = [];
  g.isSecureContext = true;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (s: string) => void written.push(s) } } });
  t.after(() => {
    g.isSecureContext = was.isSecureContext;
    if (was.navigator) Object.defineProperty(globalThis, 'navigator', was.navigator);
  });
  const { term, e, did } = fake('error: 2 failed', key('C', { ctrlKey: true, shiftKey: true }));
  assert.equal(terminalClipKey(term, e, { mac: false }), true);
  await tick();
  assert.deepEqual(written, ['error: 2 failed']);
  assert.deepEqual(did, ['stopPropagation', 'preventDefault', 'clear']);
  const none = fake('', key('C', { ctrlKey: true, shiftKey: true }));
  assert.equal(terminalClipKey(none.term, none.e, { mac: false }), true, 'nothing selected: still no inspector');
  assert.deepEqual(none.did, ['stopPropagation', 'preventDefault']);
});

test('Ctrl+Insert copies through the browser like Ctrl+C', async () => {
  const { term, e, did } = fake('x', key('Insert', { ctrlKey: true }));
  assert.equal(terminalClipKey(term, e, { mac: false }), true);
  await tick();
  assert.deepEqual(did, ['stopPropagation', 'clear']);
});
