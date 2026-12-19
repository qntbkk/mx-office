// 🔌 Connections › 📦 Marketplace library: the packages the office keeps once it downloaded them or a Project
// Manager gave them (server/marketplace/library.ts), office-wide, so a later project gets them without a download.
// Read-only for everyone who sees Connections; an admin can Remove one (the next request downloads it again).
import type { LibraryEntry, LibraryView } from '../../../shared/marketplace';
import { h, toast } from '../dom';
import { marketplaceApi } from './api';
import './marketplace.css';

const mb = (n: number) => (n >= 1024 * 1024 * 1024 ? `${(n / 1024 / 1024 / 1024).toFixed(1)} GB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const day = (at: number) => new Date(at).toISOString().slice(0, 10);

function row(e: LibraryEntry & { project?: string }, admin: boolean, removed: (v: LibraryView) => void): HTMLElement {
  const what = `${e.kind} ${e.name}${e.version ? ` ${e.version}` : ' (version not known)'}`;
  const remove = admin
    ? (h('button.btn.small.mk-lib-rm', { type: 'button', title: 'Lets this copy go: the next request for it downloads it again' }, 'Remove') as HTMLButtonElement)
    : null;
  remove?.addEventListener('click', async () => {
    remove.disabled = true;
    try {
      removed(await marketplaceApi.removeFromLibrary(e.contentId, e.key));
      toast(`📦 Removed ${what} from the office library`);
    } catch (err) {
      remove.disabled = false;
      toast((err as Error).message, 'warn');
    }
  });
  return h(
    'li.mk-lib-row',
    { 'data-key': `${e.contentId}/${e.key}` },
    h('b', {}, what),
    ` · item ${e.contentId}${e.title ? ` (${e.title})` : ''} · ${e.source === 'download' ? 'downloaded' : 'package file'} ${day(e.firstAt)}${e.project ? ` for ${e.project}` : ''} · used ${e.uses}× in ${e.projects.length} project${e.projects.length === 1 ? '' : 's'}, last ${day(e.lastAt)} · ${mb(e.bytes)} · sha256 ${e.sha256.slice(0, 12)}`,
    remove ? ' ' : null,
    remove,
  );
}

export function marketplaceLibrarySection(): HTMLElement {
  const body = h('div.mk-lib', {}, h('p.cx-note', {}, 'Loading…'));
  const paint = (v: LibraryView) =>
    body.replaceChildren(
      h('p.cx-note', {}, `Every Marketplace package the office downloaded, or was given as a file, and that passed its check, kept once for every project: a request for the same item and version uses it without a download. ${mb(v.bytes)} of at most ${mb(v.maxBytes)}; past that the least recently used go first.`),
      v.entries.length ? h('ul.mk-lib-list', {}, ...v.entries.map((e) => row(e, v.admin, paint))) : h('p.cx-note', {}, 'Nothing kept yet.'),
    );
  const load = async () => {
    try {
      paint(await marketplaceApi.library());
    } catch (err) {
      body.replaceChildren(h('p.cx-err', {}, `Couldn’t load the library: ${(err as Error).message}`));
    }
  };
  void load();
  const again = h('button.btn', { type: 'button', onclick: () => void load() }, '↻');
  again.setAttribute('aria-label', 'Load the library again');
  return h('section.cx-card', { id: 'cx-mklib' }, h('div.cx-head', {}, h('span.cx-icon', { 'aria-hidden': 'true' }, '📦'), h('h4', {}, 'Marketplace package library'), again), body);
}
