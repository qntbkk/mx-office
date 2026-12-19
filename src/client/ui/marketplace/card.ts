// A Mendix Marketplace request's card in the Overview's Needs you (shared/decisions/marketplace.ts): what is
// asked (item, version, publisher, licence, who asked, why, which branch), then its buttons:
//   Download and add     the office downloads it with its own Mendix credential (off, with why, when it has none);
//                        "Add from the office library" when the office already keeps that package (no token needed);
//   Use a package file…  a .mpk the PM downloaded from the Marketplace website (./dialog.ts), always there;
//   Ask again as …       when the office has seen what the package really is (a refused file, a download of
//                        another version): files the request again as that, replacing this one;
//   Ask for <Module>     when the install needed another module first (nothing committed): files that request;
//   Decline              with the note typed in the card's words field (portal/card-words.ts).
// A package kept because only its name or kind differs shows ONE button instead, "Add it as module XLSReport"
// (or "Use it as …" for a file the PM picked), plus Decline; a download that fails the same way every time
// offers no Download again. Only the Project Manager (an admin) acts; everyone else reads it.

import type { DecisionCard } from '../../../shared/decisions/types';
import { askAgainAs, confirmWords } from '../../../shared/marketplace';
import { h, toast } from '../dom';
import { cardExtras, kindTag, type CardCtx } from '../portal/decision-card';
import { cardWords } from '../portal/card-words';
import { marketplaceApi, type ActResult } from './api';
import { setMarketplaceView } from './feed';
import { openPackageDialog } from './dialog';
import './marketplace.css';

export function marketplaceCard(c: DecisionCard, x: CardCtx): HTMLElement {
  const m = c.marketplace!;
  const r = m.request;
  const kept = r.status === 'confirm' || r.status === 'failed' ? r.resolved : undefined;
  const hard = r.status === 'failed' && !kept && !!r.failure?.hard;
  const as = askAgainAs(r);
  const msg = h('p.mk-msg', { role: 'status', 'aria-live': 'polite' }, r.status === 'failed' && r.note ? `Last try failed: ${r.note}` : r.status === 'working' ? 'The office is adding it now…' : r.status === 'waiting' ? `Approved: waiting for ${r.by.name} to commit its work (the app has uncommitted changes). The office adds it by itself once it can.` : '');
  const words = x.admin ? cardWords(r.by.name) : undefined;
  const buttons: HTMLButtonElement[] = [];
  const btn = (cls: string, text: string, run: () => Promise<ActResult | undefined>, opts: { disabled?: boolean; title?: string; keep?: boolean } = {}) => {
    const b = h(`button.btn.small${cls}`, { type: 'button', ...(opts.title ? { title: opts.title } : {}) }, text) as HTMLButtonElement;
    // Waiting for a clean app: only Decline is left (the office adds it by itself).
    b.disabled = !!opts.disabled || r.status === 'working' || (r.status === 'waiting' && !cls.includes('mk-decline'));
    b.addEventListener('click', async () => {
      // A dialog keeps its opener enabled, so ✕ / Esc can give it focus back.
      const was = buttons.map((y) => y.disabled);
      if (!opts.keep) buttons.forEach((y) => (y.disabled = true));
      const out = await run();
      buttons.forEach((y, i) => (y.disabled = was[i]));
      if (!out) return;
      if (!out.ok) {
        msg.textContent = out.error;
        msg.classList.add('bad');
        return;
      }
      words?.clear();
      setMarketplaceView(out.view);
      if (out.request.status === 'confirm' && out.request.resolved) {
        msg.textContent = `The package is ${out.request.resolved.pkg.kind} ${out.request.resolved.pkg.name}, not what ${r.by.name} guessed: ${confirmWords(out.request.resolved)} adds it without another download.`;
        msg.classList.remove('bad');
        return;
      }
      // Ask again: a new request replaces this one.
      if (out.request.rid !== r.rid && out.request.status === 'pending') {
        toast(`Asked again as ${out.request.kind} ${out.request.name ?? ''}: ${r.by.name} is told`);
        x.done(c, 'Asked again');
        return;
      }
      if (out.request.status === 'waiting') {
        msg.textContent = `Approved: ${r.by.name}’s app has uncommitted changes, so ${r.by.name} is asked to commit; the office adds it by itself once the app is clean.`;
        msg.classList.remove('bad');
        toast(`Approved: it goes in once ${r.by.name} commits`);
        return;
      }
      const done = out.request.status === 'added' ? `Added · commit ${out.request.added?.commit?.slice(0, 7) ?? ''}` : 'Declined';
      toast(out.request.status === 'added' ? `Added to ${r.branch ?? `${r.by.name}’s folder`}: ${r.by.name} is told` : `${r.by.name} is told you declined`);
      x.done(c, done);
    });
    buttons.push(b);
    return b;
  };
  const working = (text: string) => ((msg.textContent = text), msg.classList.remove('bad'));
  const decline = () => btn('.mk-decline', `Decline: tell ${r.by.name}`, async () => marketplaceApi.act(x.floor, r.rid, 'decline', { words: words?.value() ?? '' }));
  const reask = (primary: boolean) =>
    as ? btn(`${primary ? '.primary' : ''}.mk-reask`, `Ask again as ${as.kind} ${as.name}${as.version ? ` ${as.version}` : ''}`, async () => (working('Asking again…'), marketplaceApi.act(x.floor, r.rid, 'reask')), { title: `Files ${r.by.name}’s request again as the package says it is, replacing this one (${r.by.name} is told)` }) : null;
  const needs = (r.status === 'failed' && r.failure?.needs) || [];
  const askFor = (name: string) =>
    btn('.mk-need', `Ask for ${name}`, async () => {
      working(`Asking for ${name}…`);
      const out = await marketplaceApi.act(x.floor, r.rid, 'need', { name });
      // The card stays (this one is added again once the module is in): only said.
      if (out.ok) {
        setMarketplaceView(out.view);
        msg.textContent = out.request.rid !== r.rid ? `Asked for module ${name} for ${r.by.name} (a new card). Once it is in, add this one again.` : `${r.by.name} is asked to request module ${name} (the office doesn’t know its content id yet).`;
        msg.classList.remove('bad');
        return undefined;
      }
      return out;
    }, { title: `Files a request for module ${name} for ${r.by.name}, who is told` });
  const lib = !!r.library && (!!r.version || !m.canDownload);
  const file = () => {
    const b: HTMLButtonElement = btn('.mk-file', 'Use a package file…', async () => openPackageDialog(x.floor, r, b), { keep: true });
    return b;
  };
  const acts = !x.admin
    ? h('p.pt-esc-meta', {}, 'Only the Project Manager (an admin) can act on it.')
    : kept
      ? h(
          'div.pt-esc-acts',
          {},
          btn(`${needs.length ? '' : '.primary'}.mk-confirm`, confirmWords(kept), async () => (working('Adding the kept package…'), marketplaceApi.act(x.floor, r.rid, 'confirm')), { title: 'Adds the package the office already checked and kept, as what it really is: nothing is downloaded again' }),
          ...needs.map(askFor),
          decline(),
        )
      : h(
          'div.pt-esc-acts',
          {},
          hard
            ? reask(true)
            : btn(`${needs.length ? '' : '.primary'}.mk-download`, lib ? 'Add from the office library' : 'Download and add', async () => (working(lib ? 'Checking the library’s copy…' : 'Downloading and checking…'), marketplaceApi.act(x.floor, r.rid, 'approve')), {
                disabled: !m.canDownload && !r.library,
                title: lib ? 'The office already keeps this package: it checks its copy and commits it to the branch, nothing is downloaded' : m.canDownload ? 'The office downloads it with its own Mendix credential (or uses its library’s copy when it holds that version), checks it and commits it to the branch' : (m.noDownload ?? 'The office has no Mendix token it may use'),
              }),
          ...needs.map(askFor),
          file(),
          // After a dependency failure the package is right as asked: nothing to ask again as.
          hard || needs.length ? null : reask(false),
          decline(),
        );
  return h(
    'article.pt-nitem.pt-esc.pt-dc.mk-card',
    { 'data-card': c.id, 'data-kind': c.kind, 'data-rid': r.rid, 'aria-label': `Decision: ${c.question}` },
    h('div.pt-esc-h', {}, kindTag(c), h('b.pt-esc-t', {}, c.question)),
    h('p.pt-esc-meta.pt-esc-by', {}, `from ${c.owner}`),
    c.detail ? h('p.pt-esc-q', {}, c.detail) : null,
    h('ul.mk-facts', {}, ...c.evidence.map((e) => h('li', {}, e.label, e.where ? h('small', {}, ` · ${e.where}`) : null))),
    !m.canDownload && m.noDownload && !kept && !r.library ? h('p.pt-dc-small.mk-nodl', {}, m.noDownload) : null,
    ...cardExtras({ ...c, evidence: [], notes: c.notes.filter((n) => n !== m.noDownload) }, x),
    words?.el ?? null,
    msg,
    acts,
  );
}
