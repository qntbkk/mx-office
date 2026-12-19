// 🐘 PostgreSQL (live apps)' calls to the office (server/http/routes/pg-connection.ts): plain fetches, admins only.
// The password goes up once, in the body of a save; nothing secret ever comes back.
import type { PgConnectionView, PgLoginCheck } from '../../../shared/pg-connection';
import { loadProfile } from '../../state/persist';

export type PgAnswer = PgConnectionView & { check?: PgLoginCheck };

async function call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<PgAnswer> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify({ ...body, by: loadProfile()?.name }),
  });
  const data = (await res.json().catch(() => ({}))) as PgAnswer & { error?: string };
  if (!res.ok) throw Object.assign(new Error(data.error ?? `The office said ${res.status}`), { status: res.status });
  return data;
}

export const pgConnectionApi = {
  view: () => call('GET', '/api/pg-connection'),
  save: (o: { host: string; port: string; user: string; password: string }) => call('POST', '/api/pg-connection', o),
  test: () => call('POST', '/api/pg-connection/test', {}),
  remove: () => call('POST', '/api/pg-connection/remove', {}),
};
