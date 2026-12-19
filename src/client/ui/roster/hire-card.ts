// A helper hire an agent asked for, under ✅ Approvals (server/roster/hire-guard.ts): who asks and why, the
// model it would run on, what it would cost by the hour and the day, its desk and its task, with Approve (the
// office starts it as asked) and Reject (the agent is told why). And the line that says whether this
// project's agents may hire helpers without asking (the autonomy table's "helper hires" row, off by default).

import { estimateWords } from '../../../shared/roster/helper-hires';
import type { ApprovalItem, RosterView } from '../../../shared/roster/types';
import { h, timeAgo, toast } from '../dom';
import { askText } from './ask';

/** POST /api/hire-guard/action: the team after it (with a toast when the agent couldn't be told), or undefined (with a toast saying why). */
async function hireAct(floor: string, body: Record<string, unknown>): Promise<RosterView | undefined> {
  try {
    const res = await fetch('/api/hire-guard/action', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ floor, ...body }) });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
    const v = (await res.json()) as RosterView & { warning?: string };
    // The answer stands, but the asking agent couldn't be told it: the Project Manager's to pass on.
    if (v.warning) toast(v.warning, 'warn');
    return v;
  } catch (err) {
    toast((err as Error).message, 'warn');
    return undefined;
  }
}

/** The card of one helper hire waiting for the Project Manager. */
export function hireCard(v: RosterView, it: ApprovalItem, redraw: (v: RosterView) => void): HTMLElement | null {
  const c = it.hire;
  if (!c || !it.hireId) return null;
  const decide = (action: 'approve' | 'reject', reason?: string) => void hireAct(v.floor, { action, id: it.hireId, reason }).then((r) => r && redraw(r));
  const row = (label: string, value: string) => h('li', {}, h('b', {}, `${label}: `), value);
  return h(
    'article.ro-prop.ro-prop-pending.ro-prop-hire',
    { 'data-hire': it.hireId },
    h('div.ro-prop-h', {}, h('span.ro-kind', {}, 'helper hire'), h('b.ro-prop-title', {}, `🙋 ${c.by}${c.byRole ? ` (${c.byRole})` : ''} asks to hire a helper`), h('span.ro-prop-state', {}, '⏳ Awaiting you')),
    h(
      'ul.ro-hire-facts',
      {},
      row('Why', c.why),
      row('Model', `${c.model}${c.provider && c.provider !== 'claude' ? ` (${c.provider})` : ''}`),
      row('Estimated cost', estimateWords(c.estimate)),
      row('Desk', c.desk),
      c.issue ? row('Issue', `#${c.issue}`) : null,
    ),
    h('details.ro-hire-task', {}, h('summary', {}, 'The task it would be given'), h('p.ro-prop-detail', {}, c.task)),
    h('p.ro-prop-meta', {}, `Not on the project's team: it would be tagged "off-team · hired by ${c.by}" · asked ${it.at ? timeAgo(it.at) : 'just now'}`),
    v.admin
      ? h(
          'div.ro-actions',
          {},
          h('button.btn.small.ro-approve', { type: 'button', title: `Start the helper on ${c.model}, as ${c.by} asked; ${c.by} is told who it got`, onclick: () => decide('approve') }, '✅ Approve'),
          h('button.btn.small', { type: 'button', onclick: () => askText({ title: `Reject ${c.by}'s helper hire`, label: `Why? ${c.by} is told`, long: true, ok: '❌ Reject', optional: true }, (r) => decide('reject', r || undefined)) }, '❌ Reject'),
        )
      : null,
  );
}

/** For the Project Manager, with a hire waiting or the project's own answer set: whether agents ask before hiring a helper, and the switch. */
export function helperHiresLine(v: RosterView, redraw: (v: RosterView) => void): HTMLElement | null {
  const hh = v.helperHires;
  if (!v.admin || !hh || (hh.override === undefined && !v.approvals.some((a) => a.kind === 'hire'))) return null;
  const set = (allow: boolean | null) => void hireAct(v.floor, { action: 'allow', allow }).then((r) => r && redraw(r));
  return h(
    'p.ro-sub.ro-helper-hires',
    {},
    hh.allowed ? 'Agents on this project hire helpers without asking you (tagged off-team). ' : "Helper hires: an agent's hire of an extra worker waits for your approval here (at every autonomy level, by default). ",
    hh.allowed
      ? h('button.btn.small', { type: 'button', onclick: () => set(null) }, 'Ask me first again')
      : h('button.btn.small', { type: 'button', title: 'From now on an agent’s hire starts at once on this project; the ones waiting here still need your answer', onclick: () => set(true) }, 'Let agents hire without asking'),
  );
}
