// The Marketplace action's routes (server/marketplace/, http/routes/marketplace.ts) for the Needs-you card:
// the project's requests, and the PM's buttons (Download and add, a package file by upload or by path, the one
// confirm of a kept package, Ask again as …, Ask for a module it needs first, Decline), and the office library.

import type { LibraryView, MarketplaceRequest, MarketplaceView } from '../../../shared/marketplace';

export type ActResult = { ok: true; request: MarketplaceRequest; view: MarketplaceView } | { ok: false; error: string };

async function answer(res: Response): Promise<ActResult> {
  const out = (await res.json().catch(() => ({}))) as { error?: string; request?: MarketplaceRequest; view?: MarketplaceView };
  return res.ok && out.request && out.view ? { ok: true, request: out.request, view: out.view } : { ok: false, error: out.error ?? `The office said no (${res.status})` };
}

const offline = (err: unknown): ActResult => ({ ok: false, error: `The office could not be reached (${(err as Error).message})` });

export const marketplaceApi = {
  async view(floor: string): Promise<MarketplaceView> {
    const res = await fetch(`/api/marketplace?floor=${encodeURIComponent(floor)}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as MarketplaceView;
  },
  async act(floor: string, rid: string, action: 'approve' | 'confirm' | 'reask' | 'need' | 'decline' | 'path', extra: { words?: string; path?: string; name?: string } = {}): Promise<ActResult> {
    try {
      return await answer(await fetch('/api/marketplace/action', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ floor, rid, action, ...extra }) }));
    } catch (err) {
      return offline(err);
    }
  },
  /** The office's package library (office-wide). */
  async library(): Promise<LibraryView> {
    const res = await fetch('/api/marketplace/library', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as LibraryView;
  },
  /** An admin's Remove of one library package; the library as it is after. */
  async removeFromLibrary(contentId: string, key: string): Promise<LibraryView> {
    const res = await fetch('/api/marketplace/library/remove', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contentId, key }) });
    const out = (await res.json().catch(() => ({}))) as LibraryView & { error?: string };
    if (!res.ok) throw new Error(out.error ?? `The office said no (${res.status})`);
    return out;
  },
  async upload(floor: string, rid: string, file: File): Promise<ActResult> {
    try {
      const q = new URLSearchParams({ floor, rid, name: file.name });
      return await answer(await fetch(`/api/marketplace/upload?${q}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream' }, body: file }));
    } catch (err) {
      return offline(err);
    }
  },
};
