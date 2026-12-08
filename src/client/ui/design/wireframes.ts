// The Design gallery's Wireframes section (page.ts shows it first): every wireframe of the project beside the app's
// page it is of, grouped by module: Matches (the page is there and the roles that show it may open it), Differs, Not
// built; filters by user role and state, totals, the app's pages with no wireframe, and each card's process steps
// (a link into the Processes tab). From GET /api/processes/wireframes (server/processes/); the wireframes are the
// Documents page's own files in sandboxed frames (no scripts), loaded as they scroll into view.

import { byModule, WIREFRAME_STATE_WORDS, wireframeCounts, type WireframeCard, type WireframesView, type WireframeState } from '../../../shared/processes';
import { h } from '../dom';
import { fileUrl, openDeliverable } from '../deliverables/viewer';
import './wireframes.css';

const WF_W = 1280;
const WF_H = 800;
const THUMB_W = 260;
/** Cards drawn at first; the rest behind "Show all" (a frame each). */
const FIRST = 48;

type StateFilter = 'all' | WireframeState;

export async function fetchWireframes(floor: string): Promise<WireframesView> {
  const res = await fetch(`/api/processes/wireframes?floor=${encodeURIComponent(floor)}`, { credentials: 'same-origin' });
  const out = (await res.json().catch(() => ({}))) as WireframesView & { error?: string };
  if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A link that opens another tab of this project with its own query (the tab reads it when it opens). */
function tabHref(params: Record<string, string>): string {
  const q = new URLSearchParams(location.search);
  for (const k of ['doc', 'type', 'proc', 'step']) q.delete(k);
  for (const [k, v] of Object.entries(params)) q.set(k, v);
  return `?${q}`;
}

/** The Wireframes section: a fresh element for a view; keeps its filters across redraws. */
export function wireframesSection(floor: string, v: WireframesView, ui: { role: string; state: StateFilter; all: boolean }, redraw: () => void): HTMLElement {
  const sec = h('section.dg-sec.dgw', { 'aria-label': 'Wireframes' });
  sec.append(h('h3', {}, 'Wireframes'));
  if (!v.cards.length) {
    sec.append(h('p.pf-hint', {}, v.dir ? `No wireframes in ${v.dir} on ${v.where}.` : 'This project has no wireframes yet: the toolkit’s Lead Designer writes them to design/wireframes at Stage 3, one HTML file per page.'));
    return sec;
  }
  const c = wireframeCounts(v.cards);
  const where = `${v.dir} on ${v.where}${v.commit ? ` @ ${v.commit.slice(0, 7)}` : ''}`;
  sec.append(
    h('p.pf-hint', {}, v.built.ok ? `Each wireframe beside the app’s page it is of, from ${where}, checked against the app’s model at the same commit: by structure (is the page there, may its roles open it), not by what is on it.` : `From ${where}. Not checked against the app: ${v.built.why}.`),
    h(
      'p.dgw-totals',
      {},
      h('strong', {}, plural(c.total, 'wireframe')),
      ...(v.built.ok
        ? [h('span.dgw-badge.dgw-b-matches', {}, `${c.matches} ${c.matches === 1 ? 'matches' : 'match'}`), h('span.dgw-badge.dgw-b-differs', {}, `${c.differs} ${c.differs === 1 ? 'differs' : 'differ'}`), h('span.dgw-badge.dgw-b-not-built', {}, `${c['not-built']} not built`), h('span', {}, `· ${plural(v.noWireframe.length, 'page')} with no wireframe`)]
        : []),
    ),
  );
  for (const p of v.problems.slice(0, 3)) sec.append(h('p.dgw-problem', {}, `⚠️ ${p}`));

  // Filters.
  const roleSel = h('select', { 'aria-label': 'Show the wireframes a user role may open' }, h('option', { value: '' }, 'Every role'), ...v.roles.map((r) => h('option', { value: r }, r))) as HTMLSelectElement;
  roleSel.value = ui.role;
  roleSel.onchange = () => ((ui.role = roleSel.value), (ui.all = false), redraw());
  const states: StateFilter[] = v.built.ok ? ['all', 'matches', 'differs', 'not-built'] : ['all'];
  const seg = h(
    'div.dgw-seg',
    { role: 'group', 'aria-label': 'Which wireframes to show' },
    ...states.map((s) => {
      const b = h('button', { type: 'button', class: s === ui.state ? 'on' : '', 'aria-pressed': String(s === ui.state) }, s === 'all' ? 'All' : WIREFRAME_STATE_WORDS[s]);
      b.onclick = () => ((ui.state = s), (ui.all = false), redraw());
      return b;
    }),
  );
  if (v.built.ok && v.roles.length) sec.append(h('div.dgw-filters', {}, h('label', {}, 'Role ', roleSel), seg));
  else if (v.built.ok) sec.append(h('div.dgw-filters', {}, seg));

  const shown = v.cards.filter((x) => (ui.state === 'all' || x.state === ui.state) && (!ui.role || x.roles.includes(ui.role)));
  if (!shown.length) sec.append(h('p.pf-hint', {}, 'No wireframe matches these filters.'));
  let left = ui.all ? Infinity : FIRST;
  for (const [mod, cards] of byModule(shown)) {
    if (left <= 0) break;
    const take = cards.slice(0, left);
    left -= take.length;
    sec.append(h('h4.dgw-mod', {}, mod || 'No module (not in the app)', h('small', {}, ` ${cards.length}`)), h('div.dgw-grid', {}, ...take.map((x) => card(floor, v, x))));
  }
  if (!ui.all && shown.length > FIRST) {
    const more = h('button.btn.ph-outline', { type: 'button' }, `Show all ${shown.length}`);
    more.onclick = () => ((ui.all = true), redraw());
    sec.append(h('div.dgw-more', {}, more));
  }
  if (v.built.ok && v.noWireframe.length) {
    sec.append(
      h(
        'details.dgw-none',
        {},
        h('summary', {}, `${plural(v.noWireframe.length, 'page')} of the app with no wireframe`),
        h('p.pf-hint', {}, 'The app’s own pages (Marketplace modules left out) that no wireframe is of, by its data-mx-page, its file name or PAGE-MAP.tsv.'),
        h('ul', {}, ...v.noWireframe.map((qn) => h('li', {}, h('a', { href: tabHref({ tab: 'model', doc: qn, type: 'page' }) }, qn)))),
      ),
    );
  }
  return sec;
}

function card(floor: string, v: WireframesView, x: WireframeCard): HTMLElement {
  const k = THUMB_W / WF_W;
  const frame = h('iframe.dgw-frame', { src: fileUrl(floor, 'main', x.path), sandbox: '', loading: 'lazy', referrerpolicy: 'no-referrer', tabindex: '-1', title: `Wireframe ${x.key}`, style: `width:${WF_W}px;height:${WF_H}px;transform:scale(${k})` });
  const thumb = h('button.dgw-thumb', { type: 'button', title: 'Open the wireframe full size', style: `width:${THUMB_W}px;height:${Math.round(WF_H * k)}px` }, frame);
  thumb.onclick = () => openDeliverable(floor, { path: x.path, where: [{ src: 'main', label: 'main' }] });
  const badge = v.built.ok ? h(`span.dgw-badge.dgw-b-${x.state}`, {}, WIREFRAME_STATE_WORDS[x.state]) : null;
  const page = x.page ? h('a', { href: tabHref({ tab: 'model', doc: x.page, type: 'page' }), title: 'Open the page in the Model tab' }, x.page) : h('span.pf-hint', {}, v.built.ok ? 'No page of this name in the app' : x.key);
  return h(
    'article.dgw-card',
    { 'data-state': x.state, 'data-path': x.path },
    thumb,
    h(
      'div.dgw-side',
      {},
      h('div.dgw-title', {}, h('strong', {}, x.key), badge),
      h('dl.dgw-kv', {}, h('dt', {}, 'Built page'), h('dd', {}, page), ...(x.roles.length ? [h('dt', {}, 'Who opens it'), h('dd', {}, x.roles.join(', '))] : []), h('dt', {}, 'File'), h('dd', {}, h('code', {}, x.path.slice(x.path.lastIndexOf('/') + 1)))),
      ...x.notes.map((n) => h('p.dgw-note', {}, n)),
      x.steps.length ? h('p.dgw-steps', {}, 'In ', ...x.steps.slice(0, 4).flatMap((s, i) => [i ? ', ' : '', h('a', { href: tabHref({ tab: 'processes', proc: s.process, step: s.step }), title: 'Open this step in the Processes tab' }, `${s.processTitle} › ${s.title}`)]), x.steps.length > 4 ? ` and ${x.steps.length - 4} more` : '') : null,
    ),
  );
}
