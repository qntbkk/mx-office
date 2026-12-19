// The office's Marketplace package library (server/marketplace/library.ts), office-wide: reading it is for anyone
// signed in; Remove is an admin's, from the office's own page, audited, and re-asks the password through Phone access.
//   GET  /api/marketplace/library           the kept packages, the most recently used first, and the bound
//   POST /api/marketplace/library/remove    {contentId, key}: lets one go (the next request downloads it again)
import type { Ctx } from '../../office/context.js';
import { audit, OFFICE_FLOOR } from '../../audit/index.js';
import { refuseStale } from '../../phone-access/reauth.js';
import { marketplaceOf } from '../../marketplace/index.js';
import type { LibraryView } from '../../../shared/marketplace.js';
import { readBody, send } from '../util.js';
import { fromOffice } from '../origin.js';
import type { Route } from '../router.js';

async function view(ctx: Ctx, admin: boolean): Promise<LibraryView> {
  const s = marketplaceOf(ctx);
  const entries = await s.library.list();
  return {
    admin,
    entries: entries.map((e) => ({ ...e, ...(s.libraryNote(e).project ? { project: s.libraryNote(e).project } : {}) })),
    bytes: entries.reduce((n, e) => n + e.bytes, 0),
    maxBytes: s.library.maxBytes,
  };
}

export const marketplaceLibraryRoutes = {
  view: {
    method: 'GET',
    path: '/api/marketplace/library',
    auth: 'session',
    async handle(ctx, { res, session }) {
      return send(res, 200, await view(ctx, ctx.meOf(session.account?.id).admin));
    },
  },
  remove: {
    method: 'POST',
    path: '/api/marketplace/library/remove',
    auth: 'session',
    async handle(ctx, { req, res, session }) {
      if (!fromOffice(req, ctx.cfg)) return send(res, 403, { error: 'Forbidden' });
      if (!ctx.meOf(session.account?.id).admin) return send(res, 403, { error: 'Only an admin can remove a package from the office library' });
      if (refuseStale(ctx, req, res)) return;
      let body: Record<string, unknown>;
      try {
        body = JSON.parse((await readBody(req, 4 * 1024)) || '{}') as Record<string, unknown>;
      } catch {
        return send(res, 400, { error: 'Send JSON' });
      }
      const contentId = typeof body.contentId === 'string' ? body.contentId : '';
      const key = typeof body.key === 'string' ? body.key : '';
      const s = marketplaceOf(ctx);
      const e = (await s.library.list()).find((x) => x.contentId === contentId && x.key === key);
      if (!e) return send(res, 404, { error: 'No such package in the office library' });
      await s.library.remove(contentId, key);
      const by = session.account?.name ?? 'An admin';
      audit.record({ floor: OFFICE_FLOOR, actor: { kind: 'human', name: by }, action: 'marketplace.library-remove', target: { kind: 'marketplace-library', id: `${contentId}/${key}`, label: `${e.kind} ${e.name}${e.version ? ` ${e.version}` : ''}` }, summary: `${by} removed ${e.kind} ${e.name}${e.version ? ` ${e.version}` : ''} (item ${contentId}) from the office’s Marketplace library`, details: { contentId, key, sha256: e.sha256, bytes: e.bytes } });
      return send(res, 200, await view(ctx, true));
    },
  },
} satisfies Record<string, Route>;
