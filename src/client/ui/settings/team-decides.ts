// ⚙️ Settings › 👥 Team › Team decides (server/auto-decide/): the project's veto window (30 min by default) and
// "I'm away" (the team decides at once). At a level that lets the team decide (Delegated and Autonomous), an
// agent's escalation with a recommendation goes ahead when the window ends unless you veto it on its card. Admins
// change them, everyone else sees them read-only; each change is audited as settings.change.

import { MAX_VETO_MINUTES, type AutoDecideSettings } from '../../../shared/auto-decide';
import { store } from '../../state';
import { h } from '../dom';
import { setting, type Built } from './kit';

interface View {
  settings: AutoDecideSettings;
  admin: boolean;
}

export function teamDecidesPart(): Built {
  const floor = store.floor;
  if (!floor) return { nodes: [], off: () => {} };
  const body = h('div.td-set', {}, h('p.setting-note', {}, 'Asking the office…'));
  let gone = false;
  const save = async (patch: Record<string, unknown>, note: HTMLElement) => {
    note.textContent = 'Saving…';
    const res = await fetch('/api/auto-decide/settings', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ floor, ...patch, by: store.me.account?.name ?? store.profile.name }) }).catch(() => undefined);
    const out = (await res?.json().catch(() => ({}))) as (View & { error?: string }) | undefined;
    if (gone) return;
    if (!res?.ok || !out?.settings) {
      note.textContent = `Not saved: ${out?.error ?? 'the office could not be reached'}`;
      return void load();
    }
    draw(out, 'Saved (audited).');
  };
  const draw = (v: View, said = '') => {
    const note = h('p.setting-note', { role: 'status' }, said);
    const minutes = h('input.ro-num', { type: 'number', min: '1', max: String(MAX_VETO_MINUTES), step: '1', value: String(v.settings.vetoMinutes), disabled: !v.admin, 'data-td': 'minutes', 'aria-label': 'Veto window, in minutes' }) as HTMLInputElement;
    minutes.onchange = () => void save({ vetoMinutes: Number(minutes.value) }, note);
    const away = h('input', { type: 'checkbox', checked: v.settings.away, disabled: !v.admin, 'data-td': 'away' }) as HTMLInputElement;
    away.onchange = () => void save({ away: away.checked }, note);
    body.replaceChildren(
      h('p.setting-note', {}, 'At Delegated and Autonomous, an agent’s escalation with a recommendation that the level lets the team decide (a plan, sequencing, a go-ahead, a hands-on action the team may take…) is shown as an FYI with a countdown. When the window ends without your veto, the agent is told to go ahead with its recommendation. Never the client, money, credentials, security, data loss or an action only you can take.'),
      h('label.ro-row', {}, 'Veto window ', minutes, ' min'),
      h('label.ro-check', {}, away, ' I’m away: the team decides at once (you can still veto afterwards: the agent is told to undo or change it)'),
      ...(v.admin ? [] : [h('p.setting-note', {}, 'Only an admin can change these.')]),
      ...(v.settings.by && v.settings.at ? [h('p.setting-note', {}, `Last changed by ${v.settings.by}, ${new Date(v.settings.at).toLocaleString()}.`)] : []),
      note,
    );
  };
  const load = async () => {
    try {
      const res = await fetch(`/api/auto-decide/settings?floor=${encodeURIComponent(floor)}`, { credentials: 'same-origin' });
      const v = (await res.json()) as View & { error?: string };
      if (!res.ok) throw new Error(v.error ?? `HTTP ${res.status}`);
      if (!gone) draw(v);
    } catch (err) {
      if (!gone) body.replaceChildren(h('p.setting-note', {}, `Couldn’t ask the office: ${(err as Error).message}`));
    }
  };
  void load();
  return { nodes: [setting('Team decides', 'floor', body)], off: () => (gone = true) };
}
