import './setup-tools.css';
/**
 * The setup panel's 🧰 Remembered tools (server/tool-memory/): what the office's agents installed for its projects on
 * this computer (Python, a JDK, a Playwright browser, npm and pip packages, installers kept in the office's cache),
 * office-wide, so the next project reuses them instead of downloading them again. Agents add to it with
 * `office-tools record` and ask it with `office-tools find`; the machine check names what it has in its fix hints.
 * Admins can forget one (its cached installer is deleted), after a confirm that gives focus back. One element, kept
 * across the panel's redraws (the board redraws it on every store event), so focus goes back to a button on the page.
 * Quiet (the panel after the setup is done): shown only when something is remembered.
 */
import { bytesText, KIND_LABEL, type ToolEntry, type ToolMemoryView } from '../../shared/tool-memory';
import { h, openModal } from './dom';

const FRESH_MS = 30_000;
let view: ToolMemoryView | undefined;
let fetchedAt = 0;
let opened = false;

async function call(method: 'GET' | 'POST', body?: unknown): Promise<ToolMemoryView> {
  const res = await fetch(`/api/tool-memory${method === 'POST' ? '/forget' : ''}`, { method, credentials: 'same-origin', headers: method === 'POST' ? { 'content-type': 'application/json' } : {}, body: method === 'POST' ? JSON.stringify(body) : undefined });
  const data = (await res.json().catch(() => ({}))) as ToolMemoryView & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `The office said ${res.status}`);
  return data;
}

/** Asks before forgetting; ✕, Esc or Never mind give focus back to the button it was opened from (`back` finds it, drawn anew or not). */
function confirmForget(e: ToolEntry, back: () => HTMLElement | null, go: () => void) {
  const yes = h('button.btn.danger', { type: 'button' }, 'Forget it');
  const no = h('button.btn', { type: 'button' }, 'Never mind');
  const name = `${e.name}${e.version ? ` ${e.version}` : ''}`;
  const el = h(
    'div.modal',
    { role: 'alertdialog', 'aria-label': `Forget ${name}` },
    h('header', {}, h('h2', {}, `Forget ${name}?`)),
    h('div.body', {}, h('p', {}, `Agents asking for it are no longer sent to it${e.cached ? ', and its cached installer is deleted' : ''}. What is installed on this computer stays where it is.`)),
    h('footer', {}, no, yes),
  );
  let going = false;
  const modal = openModal(el, { onClose: () => (going ? undefined : back()?.focus()) });
  no.addEventListener('click', () => modal.close());
  yes.addEventListener('click', () => {
    going = true;
    modal.close();
    go();
  });
  setTimeout(() => no.focus(), 30);
}

function where(e: ToolEntry & { present: boolean }): string {
  if (e.library) return 'Marketplace package library';
  const at = e.path ?? (e.cached ? `cached: ${e.cached.file}` : e.command ?? '');
  return `${at}${e.cached && e.path ? ` · installer cached (${bytesText(e.cached.bytes)})` : e.cached ? ` (${bytesText(e.cached.bytes)})` : ''}`;
}

function rowEl(e: ToolEntry & { present: boolean }, admin: boolean, forget: (e: ToolEntry, b: HTMLElement) => void): HTMLElement {
  const btn = admin ? h('button.btn.tm-forget', { type: 'button', 'data-key': e.key, title: 'Take it off the list (and delete its cached installer)' }, 'Forget') : null;
  btn?.addEventListener('click', () => forget(e, btn));
  return h(
    'li',
    { class: `tm-row${e.present ? '' : ' gone'}`, 'data-key': e.key },
    h(
      'div.tm-main',
      {},
      h('span.tm-name', {}, `${e.name}${e.version ? ` ${e.version}` : ''}`, h('span.tm-kind', {}, ` · ${KIND_LABEL[e.kind]}`), e.present ? null : h('span.tm-gone', {}, ' · gone from this computer')),
      h('span.tm-where', {}, where(e)),
      h('span.tm-who', {}, `For ${e.project.name}${e.by ? ` by ${e.by}` : ''} on ${new Date(e.at).toLocaleDateString()}${e.uses ? ` · reused ${e.uses}×` : ''}${e.projects.length > 1 ? ` · ${e.projects.length} projects` : ''}`),
    ),
    btn,
  );
}

function headline(v: ToolMemoryView): string {
  if (!v.entries.length) return 'Nothing yet: agents record what they install, and ask here before downloading';
  return `${v.entries.length} tool${v.entries.length === 1 ? '' : 's'} · installer cache ${bytesText(v.cacheBytes)} of ${bytesText(v.maxBytes)}`;
}

/** The one section, for the admin flag it was made for, and whether it is quiet. */
let section: { el: HTMLElement; admin: boolean; quiet: boolean; draw(v: ToolMemoryView | undefined, focus?: string): void } | undefined;

/** The section; `admin` shows Forget, `quiet` hides it while nothing is remembered. Office-wide: every project's panel shows the same list, in the same element. */
export function toolsSection(admin: boolean, quiet = false): HTMLElement {
  if (section && section.admin === admin) {
    section.quiet = quiet;
    section.el.hidden = quiet && !view?.entries.length;
  } else {
    const el = h('details.tm', { 'aria-label': 'Remembered tools' });
    el.addEventListener('toggle', () => (opened = el.open));
    const live = (sel: string) => el.querySelector<HTMLElement>(sel) ?? el.querySelector<HTMLElement>('summary');
    const sec = {
      el,
      admin,
      quiet,
      draw: (v: ToolMemoryView | undefined, focus?: string) => {
        el.open = opened;
        el.hidden = sec.quiet && !v?.entries.length;
        const forget = (e: ToolEntry, from: HTMLElement) =>
          confirmForget(
            e,
            // The list may be drawn anew while the confirm is open: back to that tool's Forget button on the page then.
            () => (from.isConnected ? from : live(`.tm-forget[data-key="${CSS.escape(e.key)}"]`)),
            async () => {
              try {
                view = await call('POST', { key: e.key });
                fetchedAt = Date.now();
              } catch {
                // Not an admin any more, or the office is restarting: what's kept is drawn.
              }
              sec.draw(view, '.tm-head');
            },
          );
        el.replaceChildren(
          h('summary', {}, h('strong', {}, '🧰 Remembered tools'), h('span.tm-head', { tabindex: '-1' }, ` · ${v ? headline(v) : '…'}`)),
          h('div.tm-body', {}, v?.entries.length ? h('ul.tm-rows', {}, ...v.entries.map((e) => rowEl(e, admin, forget))) : null, h('p.tm-note', {}, 'Agents ask the office (office-tools find) before downloading anything, and reuse what is here. Marketplace modules and widgets are kept by the package library.')),
        );
        if (focus) live(focus)?.focus();
      },
    };
    section = sec;
    sec.draw(view);
  }
  const s = section;
  if (!view || Date.now() - fetchedAt > FRESH_MS) {
    fetchedAt = Date.now();
    void call('GET')
      .then((v) => {
        view = v;
        fetchedAt = Date.now();
        s.draw(v);
      })
      .catch(() => s.draw(view));
  }
  return s.el;
}

/** Lets go of the section and what was fetched (the tests). */
export function forgetToolsSection(): void {
  section = undefined;
  view = undefined;
  fetchedAt = 0;
  opened = false;
}
