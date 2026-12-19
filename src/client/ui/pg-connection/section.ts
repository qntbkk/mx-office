// 🐘 PostgreSQL (live apps), the card on 🔌 Connections (server/pg-connection/): the host, port and user the live apps
// and every app instance the office starts for itself or its agents log in with, and the password (kept encrypted with
// the other credentials, never shown again: an empty field keeps the saved one). A line says what the office uses now
// and where its password comes from (saved here, AGENT_OFFICE_LIVE_DB_PASSWORD, live-app.json or the built-in default),
// with what is wrong with live-app.json when it can't be used. Save tests the login straight away; 🧪 Test login runs
// one psql login with the login in use now and says what the role may do (so it waits while the fields have unsaved
// changes, and what was typed survives a refused save). Either also has the office re-test its
// "can't log in to PostgreSQL" card in Needs you, which closes when the login works. Its own fetches (./api.ts).

import { PG_DEFAULT, pgWhere } from '../../../shared/pg-connection';
import { h, timeAgo, toast } from '../dom';
import { pgConnectionApi, type PgAnswer } from './api';

const HELP = '/docs/troubleshooting/live-app#the-office-cant-log-in-to-postgresql';

const input = (attrs: Record<string, string>) => h('input', { spellcheck: 'false', autocomplete: 'off', ...attrs }) as HTMLInputElement;

type Typed = { host: string; port: string; user: string; pw: string };

export function pgConnectionSection(): HTMLElement {
  const el = h('section.cx-card', { id: 'cx-postgres' }, h('p.cx-note', {}, 'Loading…'));
  let busy = false;
  let last: PgAnswer | undefined;
  /** What the fields hold now (undefined before the first paint): carried over every repaint but the one after a save or a removal. */
  let read: (() => Typed) | undefined;
  /** Runs a call; the section shows its answer. What was typed survives the busy repaint and a refusal, never a done save. */
  const run = async (what: () => Promise<PgAnswer>, done?: string, clears = false) => {
    busy = true;
    const typed = read?.();
    if (last) paint(last, typed);
    try {
      const v = await what();
      busy = false;
      paint(v, clears ? undefined : typed);
      if (done) toast(`🐘 ${done}`);
    } catch (err) {
      busy = false;
      if (last) paint(last, typed);
      toast((err as Error).message, 'warn');
    }
  };
  const paint = (v: PgAnswer, typed?: Typed) => {
    last = v;
    const shown: Typed = { host: v.saved.host ?? v.host ?? PG_DEFAULT.host, port: String(v.saved.port ?? v.port ?? PG_DEFAULT.port), user: v.saved.user ?? v.user ?? PG_DEFAULT.user, pw: '' };
    const host = input({ type: 'text', value: typed?.host ?? shown.host, placeholder: PG_DEFAULT.host, 'aria-label': 'PostgreSQL host' });
    const port = input({ type: 'text', inputmode: 'numeric', value: typed?.port ?? shown.port, placeholder: String(PG_DEFAULT.port), 'aria-label': 'PostgreSQL port' });
    const user = input({ type: 'text', value: typed?.user ?? shown.user, placeholder: PG_DEFAULT.user, 'aria-label': 'PostgreSQL user' });
    const pw = input({ type: 'password', autocomplete: 'new-password', placeholder: v.saved.password ? 'Replace the saved password (empty keeps it)' : 'The password', 'aria-label': 'PostgreSQL password' });
    if (typed?.pw) pw.value = typed.pw;
    read = () => ({ host: host.value, port: port.value, user: user.value, pw: pw.value });
    const save = h('button.btn.primary', { type: 'button' }, busy ? 'Saving…' : 'Save and test') as HTMLButtonElement;
    save.disabled = busy;
    save.addEventListener('click', () => void run(() => pgConnectionApi.save({ host: host.value, port: port.value, user: user.value, password: pw.value }), 'Saved: app starts use it from now on, no restart', true));
    pw.addEventListener('keydown', (e) => e.key === 'Enter' && save.click());
    const TEST_TITLE = 'One psql login with the login the office uses now: whether it gets in, and whether the role may create the apps’ databases';
    const test = h('button.btn', { type: 'button', title: TEST_TITLE }, '🧪 Test login') as HTMLButtonElement;
    test.addEventListener('click', () => void run(() => pgConnectionApi.test()));
    // Test login tests the login in use, not the fields: with unsaved changes it would test the old one, so it waits for Save and test.
    const dirty = () => {
      const now = read!();
      return !!now.pw || now.host.trim() !== shown.host || now.port.trim() !== shown.port || now.user.trim() !== shown.user;
    };
    const fresh = () => {
      const d = dirty();
      test.disabled = busy || d;
      test.title = d ? 'Unsaved changes: Save and test tries the new login (Test login tries the one in use now)' : TEST_TITLE;
    };
    for (const f of [host, port, user, pw]) f.addEventListener('input', fresh);
    fresh();
    const saved = v.saved.host || v.saved.user || v.saved.password;
    const forget = saved ? (h('button.btn', { type: 'button', title: 'The office goes back to AGENT_OFFICE_LIVE_DB_*, live-app.json or the default' }, 'Forget saved') as HTMLButtonElement) : null;
    if (forget) {
      forget.disabled = busy;
      forget.addEventListener('click', () => void run(() => pgConnectionApi.remove(), 'Removed from Connections', true));
    }
    const c = v.check;
    const status = !c ? h('span.cx-status', { class: 'missing' }, '➖ Not tested') : c.ok ? h('span.cx-status', { class: 'connected' }, '✅ Logs in') : h('span.cx-status', { class: 'invalid' }, c.state === 'weak' ? '⚠️ Role too weak' : '⛔ Can’t log in');
    el.replaceChildren(
      h('div.cx-head', {}, h('span.cx-icon', { 'aria-hidden': 'true' }, '🐘'), h('h4', {}, 'PostgreSQL (live apps)'), status),
      h('p.cx-where', {}, `The office logs in to ${pgWhere(v.host, v.port)} as ${v.user}; the password is ${v.sourceText}.`),
      v.fileProblem ? h('p.cx-warn', {}, `⚠️ ${v.fileProblem}`) : '',
      v.unreadable ? h('p.cx-warn', {}, '⚠️ The saved password can’t be decrypted here (saved by another Windows user, or on another machine): save it again.') : '',
      c ? h(c.ok ? 'p.cx-where' : 'p.cx-err', {}, `${c.ok ? '✅' : '⛔'} ${c.text} (${timeAgo(c.at)})`) : '',
      h('div.cx-form', {}, h('div.cx-two', {}, host, port), h('div.cx-two', {}, user, pw), h('div.cx-actions', {}, save, test, forget, h('a.cx-link', { href: HELP, target: '_blank', rel: 'noopener' }, 'When it can’t log in'))),
      v.saved.at ? h('p.cx-note', {}, `Saved here ${timeAgo(v.saved.at)}${v.saved.by ? ` by ${v.saved.by}` : ''}.`) : '',
      h('p.cx-note', {}, 'The live apps and every app the office starts for itself or its agents log in with this, and only this: a PGPASSWORD, pgpass.conf or PATH of the machine never counts. Saved here beats AGENT_OFFICE_LIVE_DB_PASSWORD, which beats live-app.json. It needs a superuser, or a role with CREATEDB and CREATEROLE. The password is kept encrypted like the other credentials and never shown again.'),
    );
  };
  void pgConnectionApi.view().then(paint, (err: Error) => el.replaceChildren(h('p.cx-err', {}, `Couldn’t load the PostgreSQL login: ${err.message}`)));
  return el;
}
