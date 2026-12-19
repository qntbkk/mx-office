import './setup-machine.css';
/**
 * The setup panel's 🩺 Machine check (server/project-preflight/): what the project's agents need on the office's
 * computer, run for real (Java and Python 3 executed, the Playwright browser build, the PostgreSQL login the Live app
 * uses, the toolkit's doctor.sh). Red rows hold "Hire the project team"; a row first-run setup can fix has its 🔧 Fix
 * (the same plan, confirm and progress window, client/first-run/fix.ts), others say what to do or the command to type.
 * 🔄 Re-check (admins) runs it again; the section polls while it runs. One element per floor, kept across the panel's
 * redraws (the board redraws it on every store event), so a 🔧 Fix window gives focus back to a button still on the page.
 * Quiet (the panel after the setup is done, or on a project that isn't a toolkit one): shown only while something is red
 * or warns, a check runs, or the office can't tell the stage (the Stage unknown card points here).
 */
import { machineRed, type MachineRow, type MachineView } from '../../shared/project-preflight';
import { h } from './dom';
import { openFix } from '../first-run/fix';

const POLL_MS = 3_000;
const ICON: Record<MachineRow['status'], string> = { ok: '✅', warn: '⚠️', fail: '❌' };
const FRESH_MS = 10_000;
/** Per floor: the last answer and when it came, and whether the section was left open (the panel is drawn again often). */
const views = new Map<string, MachineView>();
const fetched = new Map<string, number>();
const opened = new Map<string, boolean>();

async function call(method: 'GET' | 'POST', floor: string): Promise<MachineView> {
  const res = await fetch(`/api/project-preflight${method === 'POST' ? '/run' : ''}?floor=${encodeURIComponent(floor)}`, { method, credentials: 'same-origin', headers: method === 'POST' ? { 'content-type': 'application/json' } : {}, body: method === 'POST' ? '{}' : undefined });
  const data = (await res.json().catch(() => ({}))) as MachineView & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `The office said ${res.status}`);
  return data;
}

/** Starts a check for `floor` (admins; the setup panel's Re-check gates does it too). */
export async function recheckMachine(floor: string): Promise<void> {
  const v = await call('POST', floor);
  views.set(floor, v);
  fetched.set(floor, Date.now());
}

/** One row: what was found, what to do, its Fix or command. `again` finds the Fix button anew when its window closes. */
function rowEl(r: MachineRow, admin: boolean, again: (opener: HTMLElement) => void, live: (sel: string) => HTMLElement | null): HTMLElement {
  const fix = admin && r.fixId && r.status !== 'ok' ? h('button.btn.mc-fix', { type: 'button', 'data-fix': r.fixId, title: 'First-run setup’s fix: shows what it would run and asks first' }, '🔧 Fix') : null;
  const sel = `.mc-fix[data-fix="${CSS.escape(r.fixId ?? '')}"]`;
  // The section may be drawn anew while the window is open: focus goes back to the Fix button that is on the page then.
  fix?.addEventListener('click', () => openFix([r.fixId!], () => (fix.isConnected ? fix : live(sel)), () => again(fix)));
  return h(
    'li',
    { class: `mc-row ${r.status}`, 'data-id': r.id },
    h('span.mc-icon', { 'aria-hidden': 'true' }, ICON[r.status]),
    h('div.mc-main', {}, h('span.mc-label', {}, r.label), h('span.mc-text', {}, r.text), r.status !== 'ok' && r.fix ? h('span.mc-hint', {}, r.fix) : null, r.status !== 'ok' && r.command ? h('code.mc-cmd', {}, r.command) : null),
    fix,
  );
}

function headline(v: MachineView): string {
  if (!v.last) return v.running ? 'Checking this machine…' : 'Not checked yet: it runs before the team is hired, or press Re-check.';
  const red = machineRed(v.last.rows);
  const warns = v.last.rows.filter((r) => r.status === 'warn').length;
  const when = new Date(v.last.at).toLocaleTimeString();
  if (!v.last.rows.length) return `Nothing to check: not a Mendix project (checked ${when})`;
  return `${red.length ? `${red.length} to fix before the team is hired: ${red.map((r) => r.label).join(', ')}` : 'Green'}${warns ? ` · ${warns} warning${warns === 1 ? '' : 's'}` : ''} · checked ${when}${v.running ? ' · checking again…' : ''}`;
}

/** How the panel shows the section: quiet (only when it has something to say), and whether the stage is unknown (always shown then). */
export interface MachineShow {
  quiet?: boolean;
  force?: boolean;
}

interface Section {
  el: HTMLElement;
  admin: boolean;
  show: MachineShow;
  draw(v: MachineView | undefined, focus?: string): void;
  load(focus?: string): Promise<void>;
}
/** Per floor: the section's element, kept while the floor is drawn again and again. */
const sections = new Map<string, Section>();

/** Whether a quiet section has something to say: a row that isn't green, a check running, or the stage unknown. */
const worthShowing = (v: MachineView | undefined, show: MachineShow) => !show.quiet || !!show.force || !!v?.running || !!v?.last?.rows.some((r) => r.status !== 'ok');

/** The section for `floor`; `admin` shows Re-check and the Fix buttons. Draws again by itself while a check runs; the same element for the same floor. */
export function machineSection(floor: string, admin: boolean, show: MachineShow = {}): HTMLElement {
  const had = sections.get(floor);
  if (had && had.admin === admin) {
    had.show = show;
    had.el.hidden = !worthShowing(views.get(floor), show);
    const kept = views.get(floor);
    if (!kept || kept.running || Date.now() - (fetched.get(floor) ?? 0) > FRESH_MS) void had.load();
    return had.el;
  }
  const el = h('details.mc', { 'aria-label': 'Machine check' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  el.addEventListener('toggle', () => opened.set(floor, el.open));
  const live = (sel: string) => el.querySelector<HTMLElement>(sel) ?? el.querySelector<HTMLElement>('summary');
  const sec: Section = {
    el,
    admin,
    show,
    draw: (v, focus) => {
      if (!el.isConnected && timer) return;
      const red = v?.last ? machineRed(v.last.rows) : [];
      el.className = `mc ${red.length ? 'red' : v?.last?.rows.some((r) => r.status === 'warn') ? 'warn' : v?.last ? 'ok' : ''}`;
      el.hidden = !worthShowing(v, sec.show);
      el.open = opened.get(floor) ?? red.length > 0;
      const recheck = admin ? h('button.btn.mc-recheck', { type: 'button', disabled: !!v?.running, title: 'Runs the machine check again: Java, Python 3, the Playwright browser, the PostgreSQL login, the toolkit’s doctor.sh (up to a few minutes)' }, v?.running ? '⏳ Checking…' : '🔄 Re-check machine') : null;
      recheck?.addEventListener('click', () => void again(recheck));
      el.replaceChildren(
        h('summary', {}, h('strong', {}, '🩺 Machine check'), h('span.mc-head', {}, ` · ${v ? headline(v) : '…'}`)),
        h('div.mc-body', {}, v?.last?.rows.length ? h('ul.mc-rows', {}, ...v.last.rows.map((r) => rowEl(r, admin, (b) => void again(b), live))) : null, h('div.mc-foot', {}, h('span.mc-note', {}, 'Red rows hold hiring the project team until they are fixed.'), recheck)),
      );
      if (focus) live(focus)?.focus();
      if (timer) clearTimeout(timer);
      timer = v?.running ? setTimeout(() => void sec.load(), POLL_MS) : undefined;
    },
    load: async (focus) => {
      if (!el.isConnected && timer) return;
      try {
        const v = await call('GET', floor);
        views.set(floor, v);
        fetched.set(floor, Date.now());
        sec.draw(v, focus);
      } catch {
        sec.draw(views.get(floor), focus);
      }
    },
  };
  const again = async (from: HTMLElement) => {
    const focus = from.classList.contains('mc-recheck') ? '.mc-recheck' : from.dataset.fix ? `.mc-fix[data-fix="${CSS.escape(from.dataset.fix)}"]` : undefined;
    try {
      await recheckMachine(floor);
    } catch {
      // Not an admin any more, or the office is restarting: what's kept is drawn.
    }
    sec.draw(views.get(floor), focus);
  };
  sections.set(floor, sec);
  const kept = views.get(floor);
  sec.draw(kept);
  if (!kept || kept.running || Date.now() - (fetched.get(floor) ?? 0) > FRESH_MS) void sec.load();
  return el;
}

/** Lets go of a floor's section (a deleted project; the tests). */
export function forgetMachineSection(floor: string): void {
  sections.delete(floor);
  views.delete(floor);
  fetched.delete(floor);
  opened.delete(floor);
}
