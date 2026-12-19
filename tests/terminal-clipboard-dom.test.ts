// Copy and paste in a worker's terminal (ui/terminal.ts, ui/termclip.ts, ui/term-drops.ts) in headless Chromium, off a Mac:
//   - Ctrl+C with nothing selected still interrupts (^C); with a selection (a double-click on a word) it copies
//     it and types nothing, the selection cleared after, so the next Ctrl+C interrupts again
//   - Ctrl+Shift+C copies without opening the inspector (the key is cancelled; the page isn't a secure
//     context, so it goes through the browser's copy command), Ctrl+Insert copies
//   - Ctrl+V, Ctrl+Shift+V and Shift+Insert paste: the browser fires its paste and no ^V is typed; text
//     pasted goes in exactly once, bracketed when the program asks; a screenshot (a file and no text) goes
//     up as a dropped file and only its path is typed
//   - Ctrl+[ still sends Esc, and plain keys still type
//   - the Expert session pane (ui/expert/term.ts) pastes the same way, a screenshot up as a file, and an
//     empty paste types nothing
// The machine's clipboard is never written or read into the terminal: the browser's own copy is stopped before
// xterm puts the selection on it (with nothing selected in the page the browser then copies nothing), and its
// own paste is cancelled; the text pasted is a paste event of the test's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright-core';
import { findChrome } from '../scripts/perf/pages.mjs';

const root = path.join(import.meta.dirname, '..');
const chrome = findChrome();

// The Expert session pane (ui/expert/term.ts): the same Ctrl+V handling, and its own screenshot paste.
const EXPERT = `import '../lite.css';
  import { Terminal } from '@xterm/xterm';
  import { store } from '../state';
  import { sessionTerm } from './expert/term';
  const open = Terminal.prototype.open;
  Terminal.prototype.open = function (el) { window.__term = this; return open.call(this, el); };
  window.__sent = [];
  store.floor = 'f1';
  store.workers.set('w1', { id: 'w1', name: 'Sam', kind: 'agent', status: 'idle', color: '#0f766e', cols: 80, rows: 24, viewers: [], viewerIds: [], floor: 'f1' });
  const listeners = [];
  const host = document.createElement('div');
  host.style.cssText = 'width: 800px; height: 400px';
  document.querySelector('.lite-main').append(host);
  sessionTerm({ send: (m) => window.__sent.push(m), onMessage: (f) => listeners.push(f) }, host).show('w1');
  const route = (m) => listeners.forEach((f) => f(m));
  route({ t: 'term.snapshot', workerId: 'w1', cols: 80, rows: 24, data: 'hello world\\r\\n$ ' });
  window.__data = (data) => route({ t: 'term.data', workerId: 'w1', data });
  window.__inputs = () => window.__sent.filter((m) => m.t === 'term.input').map((m) => m.data);`;

/** The office's worker terminal window, or (`expert`) the Expert session pane's terminal, open on worker w1. */
async function harness(view: 'window' | 'expert' = 'window'): Promise<{ js: string; css: string }> {
  const out = await build({
    stdin: {
      contents: view === 'expert' ? EXPERT : `import '../lite.css';
        import { Terminal } from '@xterm/xterm';
        import { store } from '../state';
        import { openTerminal, routeTerminalMessage } from './terminal';
        // The terminal the office opens, for the test to select in and read.
        const open = Terminal.prototype.open;
        Terminal.prototype.open = function (el) { window.__term = this; return open.call(this, el); };
        window.__sent = [];
        store.floor = 'f1';
        store.workers.set('w1', { id: 'w1', name: 'Sam', kind: 'shell', status: 'idle', color: '#0f766e', cols: 80, rows: 24, viewers: [], viewerIds: [], floor: 'f1' });
        openTerminal({ send: (m) => window.__sent.push(m), onMessage() {} }, 'w1');
        routeTerminalMessage({ t: 'term.snapshot', workerId: 'w1', cols: 80, rows: 24, data: 'hello world\\r\\n$ ' });
        window.__data = (data) => routeTerminalMessage({ t: 'term.data', workerId: 'w1', data });
        window.__inputs = () => window.__sent.filter((m) => m.t === 'term.input').map((m) => m.data);`,
      resolveDir: path.join(root, 'src/client/ui'),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    outdir: 'out',
    format: 'iife',
    loader: { '.css': 'css', '.png': 'empty', '.svg': 'empty', '.woff2': 'empty', '.ttf': 'empty' },
    logLevel: 'silent',
  });
  return { js: out.outputFiles.find((f) => f.path.endsWith('.js'))!.text, css: out.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? '' };
}

type W = {
  __term: { hasSelection(): boolean; getSelection(): string; select(c: number, r: number, n: number): void; focus(): void; clearSelection(): void; cols: number; rows: number; textarea: HTMLTextAreaElement; buffer: { active: { getLine(y: number): { translateToString(trim: boolean): string } | undefined } } };
  __inputs(): string[];
  __data(d: string): void;
  __copies: { target: string; has: boolean; text: string }[];
  __pastes: string[];
  __key: KeyboardEvent;
};

const inputs = (page: Page) => page.evaluate(() => (window as unknown as W).__inputs());
const copies = (page: Page) => page.evaluate(() => (window as unknown as W).__copies);
const pastes = (page: Page) => page.evaluate(() => (window as unknown as W).__pastes);
const selected = (page: Page) => page.evaluate(() => (window as unknown as W).__term.hasSelection());
/** Whether the last key pressed was cancelled, after everything had a go at it. */
const cancelled = (page: Page) => page.evaluate(() => (window as unknown as W).__key.defaultPrevented);
const select = (page: Page, col: number, len: number) =>
  page.evaluate(([c, n]) => {
    const t = (window as unknown as W).__term;
    t.select(c, 0, n);
    t.focus();
  }, [col, len]);
/** Pastes as the browser does, with the test's own clipboard: text, or a file and no text. */
const paste = (page: Page, what: { text?: string; file?: string }) =>
  page.evaluate(({ text, file }) => {
    const dt = new DataTransfer();
    if (text !== undefined) dt.setData('text/plain', text);
    if (file) dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], file, { type: 'image/png' }));
    (window as unknown as W).__term.textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, what);
const settle = (page: Page) => page.waitForTimeout(60);

const OFF_MAC = { skip: !chrome ? 'no Chromium here' : process.platform === 'darwin' ? 'on a Mac ⌘C / ⌘V are the clipboard keys and Ctrl+C stays ^C' : false, timeout: 120_000 };

/** A page with the terminal `view` open and showing, its clipboard recorded and kept off the machine's. */
async function openPage(browser: Browser, view: 'window' | 'expert') {
  const h = await harness(view);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const drops: string[] = [];
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith('http://office.test/lite')) return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>office</title>' });
    if (u.includes('/api/term/drop')) return drops.push(new URL(u).searchParams.get('name') ?? ''), r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ path: 'C:/office/drops/shot.png' }) });
    return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });
  await page.goto('http://office.test/lite');
  await page.setContent(`<!doctype html><html data-theme="portal-light"><head><meta charset="utf-8"><style>${h.css}</style></head><body class="lite"><main class="lite-main"></main><div id="modal-root"></div><div id="toasts"></div></body></html>`);
  // Keep the machine's clipboard out of it (see the top): the browser's copy and paste are recorded, then stopped.
  await page.evaluate(() => {
    const w = window as unknown as W;
    w.__copies = [];
    w.__pastes = [];
    addEventListener('keydown', (e) => (w.__key = e), true);
    addEventListener(
      'copy',
      (e) => {
        w.__copies.push({ target: (e.target as HTMLElement).className, has: w.__term.hasSelection(), text: w.__term.getSelection() });
        e.stopImmediatePropagation();
      },
      true,
    );
    addEventListener(
      'paste',
      (e) => {
        if (!e.isTrusted) return;
        w.__pastes.push((e.target as HTMLElement).className);
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );
  });
  await page.addScriptTag({ content: h.js });
  await page.waitForFunction(() => (window as unknown as W).__term?.buffer.active.getLine(0)?.translateToString(true) === 'hello world');
  await settle(page);
  return { page, errors, drops };
}

test('in a browser, off a Mac: Ctrl+C copies a selection and still interrupts without one, Ctrl+V pastes once', OFF_MAC, async () => {
  const browser = await chromium.launch({ headless: true, executablePath: chrome!, args: ['--headless=new'] });
  try {
    const { page, errors, drops } = await openPage(browser, 'window');
    const typed = () => inputs(page);
    await page.evaluate(() => (window as unknown as W).__term.focus());

    // Nothing selected: Ctrl+C is the interrupt it always was.
    await page.keyboard.press('Control+c');
    await settle(page);
    assert.deepEqual(await typed(), ['\x03'], 'Ctrl+C with nothing selected sends ^C');
    assert.deepEqual(await copies(page), [], 'and copies nothing');

    // A word double-clicked, then Ctrl+C: copied, nothing typed, the selection gone after.
    const screen = await page.$eval('.term .xterm-screen', (e) => e.getBoundingClientRect().toJSON() as DOMRect);
    const cell = await page.evaluate(() => ({ cols: (window as unknown as W).__term.cols, rows: (window as unknown as W).__term.rows }));
    await page.mouse.dblclick(screen.x + (2.5 * screen.width) / cell.cols, screen.y + (0.5 * screen.height) / cell.rows);
    assert.equal(await page.evaluate(() => (window as unknown as W).__term.getSelection()), 'hello', 'the double-click selected the word');
    await page.keyboard.press('Control+c');
    await settle(page);
    assert.deepEqual(await copies(page), [{ target: 'xterm-helper-textarea', has: true, text: 'hello' }], 'the browser copies, with the selection still there for xterm to put on the clipboard');
    assert.equal(await cancelled(page), false, 'the key left to the browser');
    assert.deepEqual(await typed(), ['\x03'], 'no ^C sent to the agent');
    assert.equal(await selected(page), false, 'the selection cleared once copied');
    await page.keyboard.press('Control+c');
    await settle(page);
    assert.deepEqual(await typed(), ['\x03', '\x03'], 'so the next Ctrl+C interrupts');

    // Ctrl+Shift+C: copied by the office itself, the key cancelled so no inspector opens.
    await select(page, 6, 5);
    await page.keyboard.press('Control+Shift+C');
    await settle(page);
    assert.deepEqual((await copies(page)).slice(1), [{ target: 'xterm-helper-textarea', has: true, text: 'world' }], 'Ctrl+Shift+C copies');
    assert.equal(await cancelled(page), true, 'Ctrl+Shift+C is cancelled (the inspector)');
    assert.equal(await selected(page), false);
    // Ctrl+Insert copies a selection too.
    await select(page, 0, 5);
    await page.keyboard.press('Control+Insert');
    await settle(page);
    assert.deepEqual((await copies(page)).slice(2), [{ target: 'xterm-helper-textarea', has: true, text: 'hello' }], 'Ctrl+Insert copies');
    assert.deepEqual(await typed(), ['\x03', '\x03'], 'and none of them typed anything');

    // Ctrl+V and the other paste keys: the browser's paste, and no ^V.
    for (const k of ['Control+v', 'Control+Shift+V', 'Shift+Insert']) {
      await page.keyboard.press(k);
      await settle(page);
      assert.equal(await cancelled(page), false, `${k} left to the browser`);
    }
    assert.deepEqual(await pastes(page), ['xterm-helper-textarea', 'xterm-helper-textarea', 'xterm-helper-textarea'], 'each fires the browser’s paste on the terminal');
    assert.deepEqual(await typed(), ['\x03', '\x03'], 'no ^V typed');

    // What a paste carries goes in once (xterm's paste; the office's screenshot listener lets text by).
    await paste(page, { text: 'echo hi' });
    await settle(page);
    assert.deepEqual((await typed()).slice(2), ['echo hi'], 'pasted text typed exactly once');
    // Bracketed when the program asks for it, as Claude Code does.
    await page.evaluate(() => (window as unknown as W).__data('\x1b[?2004h'));
    await settle(page);
    await paste(page, { text: 'two\nlines' });
    await settle(page);
    assert.deepEqual((await typed()).slice(3), ['\x1b[200~two\rlines\x1b[201~'], 'bracketed paste, once');
    await page.evaluate(() => (window as unknown as W).__data('\x1b[?2004l'));
    await settle(page);
    // A screenshot (a file, no text) goes up as a dropped file and only its path is typed.
    await paste(page, { file: 'shot.png' });
    await page.waitForFunction(() => (window as unknown as W).__inputs().some((d) => d.includes('shot.png')));
    await settle(page);
    assert.deepEqual(drops, ['shot.png'], 'the screenshot uploaded once');
    assert.deepEqual((await typed()).slice(4), ['C:/office/drops/shot.png'], 'its path typed, and nothing pasted by xterm besides');

    // The other keys are as they were.
    await page.evaluate(() => (window as unknown as W).__term.focus());
    await page.keyboard.press('Control+[');
    await page.keyboard.press('a');
    await settle(page);
    assert.deepEqual((await typed()).slice(5), ['\x1b', 'a'], 'Ctrl+[ still sends Esc, a key still types');
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
  }
});

test('in a browser, off a Mac: the Expert session pane pastes with Ctrl+V too, a screenshot going in as a file', OFF_MAC, async () => {
  const browser = await chromium.launch({ headless: true, executablePath: chrome!, args: ['--headless=new'] });
  try {
    const { page, errors, drops } = await openPage(browser, 'expert');
    const typed = () => inputs(page);
    await page.evaluate(() => (window as unknown as W).__term.focus());

    // Ctrl+V is the browser's paste here as well, not ^V.
    await page.keyboard.press('Control+v');
    await settle(page);
    assert.equal(await cancelled(page), false, 'Ctrl+V left to the browser');
    assert.deepEqual(await pastes(page), ['xterm-helper-textarea'], 'which fires its paste on the terminal');
    assert.deepEqual(await typed(), [], 'no ^V typed');

    // Text pastes once; a clipboard with nothing on it sends nothing (not an empty input).
    await paste(page, { text: 'echo hi' });
    await paste(page, { text: '' });
    await settle(page);
    assert.deepEqual(await typed(), ['echo hi'], 'pasted text typed exactly once, an empty paste not at all');

    // A screenshot (a file, no text) goes up to the office and only its path is typed, as in the terminal window.
    await paste(page, { file: 'shot.png' });
    await page.waitForFunction(() => (window as unknown as W).__inputs().some((d) => d.includes('shot.png')));
    await settle(page);
    assert.deepEqual(drops, ['shot.png'], 'the screenshot uploaded once');
    assert.deepEqual(await typed(), ['echo hi', 'C:/office/drops/shot.png'], 'its path typed, and nothing pasted by xterm besides');

    // Copying and the interrupt are as in the window.
    await select(page, 6, 5);
    await page.keyboard.press('Control+c');
    await settle(page);
    assert.deepEqual(await copies(page), [{ target: 'xterm-helper-textarea', has: true, text: 'world' }], 'Ctrl+C copies the selection');
    await page.keyboard.press('Control+c');
    await settle(page);
    assert.deepEqual((await typed()).slice(2), ['\x03'], 'and with nothing selected interrupts');
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
  }
});
