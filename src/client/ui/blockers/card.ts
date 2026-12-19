// An office-owned blocker's card in the Overview's Needs you (shared/decisions/blocker.ts): ONE card for what stops
// every agent the same way ("The office can't log in to PostgreSQL"), what the office's own test found, who it holds
// back and which escalations joined it. Its buttons:
//   Re-check now            the office runs its own test now; the card closes only when it passes (pressing proves nothing);
//   Set it in Connections   🔌 Connections at PostgreSQL (live apps), where the login is fixed (a save re-tests it too).
// Only the Project Manager (an admin) acts; everyone else reads it.

import type { DecisionCard } from '../../../shared/decisions/types';
import { h, timeAgo, toast } from '../dom';
import { cardExtras, kindTag, type CardCtx } from '../portal/decision-card';
import { openConnections } from '../connections';
import { blockersApi, setBlockersView } from './feed';

export function blockerCard(c: DecisionCard, x: CardCtx): HTMLElement {
  const b = c.blocker!.blocker;
  const msg = h('p.mk-msg', { role: 'status', 'aria-live': 'polite' }, b.lastCheck ? `The office’s last test (${timeAgo(b.lastCheck.at)}): ${b.lastCheck.ok ? 'works' : 'still failing'}.` : '');
  const recheck = h('button.btn.small.primary.blk-recheck', { type: 'button', title: 'The office tests its own login now and closes this card only when it works' }, '🔄 Re-check now') as HTMLButtonElement;
  recheck.addEventListener('click', async () => {
    recheck.disabled = true;
    msg.classList.remove('bad');
    msg.textContent = 'The office is testing its login…';
    try {
      const v = await blockersApi.recheck(x.floor, b.kind);
      if (v.cleared.includes(b.kind)) {
        toast('🐘 The office logs in to PostgreSQL again: every agent it held back is told');
        setBlockersView(v);
        x.done(c, 'Fixed: the office’s own test passed');
        return;
      }
      const now = v.blockers.find((y) => y.kind === b.kind);
      msg.textContent = `Still failing: ${now?.lastCheck?.text ?? 'the office’s test did not pass'}`;
      msg.classList.add('bad');
      setBlockersView(v);
    } catch (err) {
      msg.textContent = (err as Error).message;
      msg.classList.add('bad');
    } finally {
      recheck.disabled = false;
    }
  });
  // The window gives focus back to this button when it closes (✕ or Esc).
  const fix = h('button.btn.small.blk-connections', { type: 'button', title: '🔌 Connections › PostgreSQL (live apps): host, port, user and password, with Test login' }, '🔌 Set it in Connections') as HTMLButtonElement;
  fix.addEventListener('click', () => void openConnections('postgres', () => fix.focus()));
  const acts = x.admin ? h('div.pt-esc-acts', {}, recheck, fix) : h('p.pt-esc-meta', {}, 'Only the Project Manager (an admin) can fix it.');
  return h(
    'article.pt-nitem.pt-esc.pt-dc.blk-card',
    { 'data-card': c.id, 'data-kind': c.kind, 'data-blocker': b.kind, 'aria-label': `Office blocker: ${c.question}` },
    h('div.pt-esc-h', {}, kindTag(c), h('b.pt-esc-t', {}, c.question)),
    h('p.pt-esc-meta.pt-esc-by', {}, `from the office · since ${timeAgo(b.since)}`),
    c.detail ? h('p.pt-esc-q', {}, c.detail) : null,
    ...cardExtras(c, x),
    msg,
    acts,
  );
}
