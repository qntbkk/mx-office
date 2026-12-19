// Credentials in Needs you's cards (shared/secret-text.ts, shared/blockers.ts): a reply typed into a card that looks
// like a password or token gets a warning under it at once (the office takes such values out before it stores or
// sends a reply anyway) with "Set it in Connections" instead; a card about the database login gets a
// "Set it in Connections" button of its own, for an admin. Both open 🔌 Connections at PostgreSQL (live apps), and
// the window gives focus back to the button that opened it when it closes (✕ or Esc).

import { looksLikeSecret } from '../../../shared/secret-text';
import { isCredentialCard } from '../../../shared/blockers';
import { h } from '../dom';
import { openConnections } from '../connections';

const connectionsButton = (cls: string) => {
  const b = h(`button.btn.small${cls}`, { type: 'button', title: '🔌 Connections › PostgreSQL (live apps): the office keeps the database login there, encrypted' }, '🔌 Set it in Connections') as HTMLButtonElement;
  b.addEventListener('click', () => void openConnections('postgres', () => b.focus()));
  return b;
};

/** The reply boxes already watched (a card is wrapped again when it repaints). */
const guarded = new WeakSet<Element>();

/** Watches every reply box in `card`: a credential-looking reply gets the warning and the button under it. */
export function guardReplies(card: HTMLElement): void {
  for (const box of card.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type="text"]')) {
    if (guarded.has(box)) continue;
    guarded.add(box);
    const warn = h('p.pt-dc-small.cx-warn.secret-warn', { role: 'status', hidden: true }, '⚠️ This looks like a password or token. Don’t send it in a reply: the office takes it out before it stores or sends anything. Put it in 🔌 Connections instead. ', connectionsButton('.secret-fix'));
    box.after(warn);
    const look = () => (warn.hidden = !looksLikeSecret(box.value));
    box.addEventListener('input', look);
    look();
  }
}

/** A card about the database login (its words, BLOCKER_RULE's): a "Set it in Connections" button for an admin. */
export function credentialAssist(card: HTMLElement, words: string, admin: boolean): void {
  if (!admin || card.querySelector('.cred-fix') || !isCredentialCard(words)) return;
  const b = connectionsButton('.cred-fix');
  const acts = card.querySelector('.pt-esc-acts');
  if (acts) acts.append(b);
  else card.append(h('div.pt-esc-acts', {}, b));
}

/** Both, for one card. */
export function credentialCard(card: HTMLElement, words: string, admin: boolean): HTMLElement {
  guardReplies(card);
  credentialAssist(card, words, admin);
  return card;
}
