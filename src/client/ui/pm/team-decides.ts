// A team-decides card (server/auto-decide/, shared/auto-decide.ts): an FYI saying what the team will do and when,
// with a countdown and Veto / change. Drawn by the Overview's Needs you (ui/portal/needs-card.ts) as a full card,
// and as a strip on the Team tab's escalation card (./escalations.ts). Veto / change opens a small dialog: Veto
// makes it your decision (before the window ends) or tells the agent to undo it (after); what you write goes with
// it as your answer, or as what to do instead. The dialog's ✕ and Esc close it and give focus back to the button.

import type { DecisionCard } from '../../../shared/decisions/types';
import type { Escalation } from '../../../shared/roster/escalation';
import { leftWords, teamPending } from '../../../shared/auto-decide';
import { store } from '../../state';
import { h, openModal, timeAgo, toast } from '../dom';
import { cardExtras, kindTag, type CardCtx } from '../portal/decision-card';
import './team-decides.css';

/** Who the office's own team-decides steps are by (server/auto-decide/ TEAM_BY). */
const OFFICE = 'The office';

/** Sends a veto; true when the office took it (a refusal is toasted). */
export async function sendVeto(floor: string, id: string, text: string): Promise<boolean> {
  try {
    const res = await fetch('/api/auto-decide/veto', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ floor, id, text, by: store.me.account?.name ?? store.profile.name }) });
    const out = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast(out.error ?? 'The office could not veto it just now', 'warn');
      return false;
    }
    return true;
  } catch {
    toast('The office could not be reached', 'warn');
    return false;
  }
}

/** What the window is about, in a line: "Goes ahead with “…” in 12 min unless you veto." */
function windowLine(e: Pick<Escalation, 'by' | 'recommendation' | 'teamDecides'>, now: number): string {
  const t = e.teamDecides!;
  if (t.mode === 'route') return `Sent to ${t.to?.name ?? 'the team'} first: they answer ${e.by} (${leftWords(t.until, now)} to take it over).`;
  return `${e.by} goes ahead with “${e.recommendation ?? 'the recommendation'}” unless you veto (${leftWords(t.until, now)}).`;
}

/** The countdowns drawn, brought up to date by one clock while any is left (a card kept aside and drawn again keeps counting). */
const counting = new Map<HTMLElement, Pick<Escalation, 'by' | 'recommendation' | 'teamDecides'>>();
let clock: ReturnType<typeof setInterval> | undefined;

function recount() {
  const now = Date.now();
  for (const [el, e] of counting) {
    // A minute past its window and off the page: the card is gone (decided, vetoed or redrawn).
    if (!el.isConnected && (e.teamDecides?.until ?? 0) + 60_000 < now) counting.delete(el);
    else el.textContent = windowLine(e, now);
  }
  if (!counting.size && clock) {
    clearInterval(clock);
    clock = undefined;
  }
}

/** A countdown that keeps itself up to date. */
function countdown(e: Pick<Escalation, 'by' | 'recommendation' | 'teamDecides'>): HTMLElement {
  const el = h('p.td-left', { role: 'timer', 'aria-live': 'off' }, windowLine(e, Date.now()));
  counting.set(el, e);
  clock ??= setInterval(recount, 15_000);
  return el;
}

/** The Veto / change dialog; `done` hears it went through. */
export function vetoDialog(floor: string, e: Pick<Escalation, 'id' | 'by' | 'title' | 'recommendation' | 'teamDecides' | 'status'>, opener: HTMLElement | null, done?: () => void): void {
  const before = teamPending(e as Escalation);
  const box = h('textarea.td-text', { rows: 3, maxlength: 4000, placeholder: before ? `Your answer for ${e.by} (optional: leave it empty to answer it yourself later)` : `What ${e.by} should do instead (optional)`, 'aria-label': before ? `Your answer for ${e.by}` : `What ${e.by} should do instead` }) as HTMLTextAreaElement;
  const msg = h('p.td-msg', { role: 'status', 'aria-live': 'polite' });
  const go = h('button.btn.primary.td-go', { type: 'button' }, before ? 'Veto' : `Veto: tell ${e.by} to undo it`) as HTMLButtonElement;
  const cancel = h('button.btn.td-cancel', { type: 'button' }, 'Cancel');
  const content = h(
    'div.modal.td-modal',
    { role: 'dialog', 'aria-label': `Veto or change: ${e.title}` },
    h('header', {}, h('h2', {}, 'Veto / change')),
    h(
      'div.body',
      {},
      h('p', {}, h('b', {}, e.title)),
      e.recommendation ? h('p', {}, `The team's decision: ${e.recommendation}`) : null,
      h('p.td-small', {}, before ? 'Before the window ends: it becomes your decision. Write your answer to send it now, or leave it empty and answer it on its card.' : `The team's decision went out already: ${e.by} is told to undo or change it, with what you write.`),
      box,
      msg,
    ),
    h('footer', {}, h('span.grow'), cancel, go),
  );
  const modal = openModal(content, { onClose: () => opener?.focus() });
  cancel.addEventListener('click', () => modal.close());
  go.addEventListener('click', async () => {
    go.disabled = true;
    msg.textContent = 'Sending…';
    const ok = await sendVeto(floor, e.id, box.value.trim());
    go.disabled = false;
    msg.textContent = '';
    if (!ok) return;
    toast(before ? (box.value.trim() ? `Vetoed: your answer is sent to ${e.by}` : 'Vetoed: it is your decision now') : `Vetoed: ${e.by} is told to undo or change it`);
    modal.close();
    done?.();
  });
  box.focus();
}

/** The Veto / change button for escalation `e`. */
function vetoButton(floor: string, e: Escalation, done?: () => void): HTMLButtonElement {
  const b = h('button.btn.small.td-veto', { type: 'button', title: 'Stop the team going ahead: it becomes your decision (or, after the window, the agent is told to undo it)' }, 'Veto / change') as HTMLButtonElement;
  b.addEventListener('click', () => vetoDialog(floor, e, b, done));
  return b;
}

/** The Overview's Needs you card for a team-decides FYI. */
export function teamDecidesCard(c: DecisionCard, x: CardCtx, e: Escalation): HTMLElement {
  const acts = x.admin ? h('div.pt-esc-acts', {}, vetoButton(x.floor, e, () => x.done(c, 'Vetoed'))) : h('p.pt-esc-meta', {}, 'Only the Project Manager (an admin) can veto it.');
  return h(
    'article.pt-nitem.pt-esc.pt-dc.td-card',
    { 'data-id': e.id, 'data-card': c.id, 'data-kind': 'team-decides', 'aria-label': `Team decides: ${c.question}` },
    h('div.pt-esc-h', {}, kindTag(c), h('span.td-tag', {}, 'Team decides'), h('b.pt-esc-t', {}, c.question)),
    h('p.pt-esc-meta.pt-esc-by', {}, [c.owner && `from ${c.owner}`, c.since ? timeAgo(c.since) : ''].filter(Boolean).join(' · ')),
    countdown(e),
    c.detail ? h('p.pt-esc-q', {}, c.detail) : null,
    ...cardExtras(c, x),
    acts,
  );
}

/** The strip on the Team tab's escalation card: the countdown and Veto / change, while it's in its window or once decided. */
export function teamDecidesStrip(floor: string, e: Escalation, admin: boolean): HTMLElement | null {
  const t = e.teamDecides;
  if (!t) return null;
  if (teamPending(e)) return h('div.td-strip', {}, h('span.td-tag', {}, 'Team decides'), countdown(e), admin ? vetoButton(floor, e) : null);
  const when = t.decidedAt ? ` ${timeAgo(t.decidedAt)}` : '';
  // A routed question is closed only once its member answered: say who, not "went ahead".
  if (t.state === 'decided') return h('div.td-strip.done', {}, h('span.td-tag', {}, t.mode === 'route' ? 'Team answered' : 'Team decided'), h('p.td-left', {}, t.mode === 'route' ? `${t.answered?.by ?? t.to?.name ?? 'The team'} answered ${e.by}${when}.` : `No veto: went ahead${when}.`), admin && t.mode === 'decide' ? vetoButton(floor, e) : null);
  // Handed back by the office (a routed question nobody answered, an answer it couldn't send, a +1 asking for you): it's yours now.
  if (t.state === 'vetoed' && t.vetoed && t.vetoed.by === OFFICE) return h('div.td-strip.vetoed', {}, h('span.td-tag', {}, 'Handed back to you'), h('p.td-left', {}, `${t.vetoed.text ? `${t.vetoed.text[0].toUpperCase()}${t.vetoed.text.slice(1)}` : 'The team couldn’t decide it'} (${timeAgo(t.vetoed.at)}).`));
  if (t.state === 'vetoed' && t.vetoed) return h('div.td-strip.vetoed', {}, h('span.td-tag', {}, 'Vetoed'), h('p.td-left', {}, `${t.vetoed.by} vetoed it ${timeAgo(t.vetoed.at)}${t.vetoed.after ? `: ${e.by} was told to undo or change it` : ''}.`));
  return null;
}
