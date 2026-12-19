// 🐘 PostgreSQL (live apps), a section of 🔌 Connections (server/pg-connection/): the live apps' database login. Admins
// (operators) only, like the other credentials, from the office's own pages. The password comes in once, in a POST
// body, and never goes back out: every answer is the section's view (host, port, user, where the password comes from,
// whether one is saved here, the last Test login). A save or a Test login also has the office re-test its open
// "can't log in to PostgreSQL" blocker (blockers/), which closes it when the login works.
//   GET  /api/pg-connection          the view
//   POST /api/pg-connection          {host, port, user, password?}: saved (an empty password keeps the saved one), then tested
//   POST /api/pg-connection/test     Test login with the login in use now
//   POST /api/pg-connection/remove   forget what is saved here
import type { Route } from '../router.js';
import { readBody, sameOrigin, send } from '../util.js';
import { refuseStale } from '../../phone-access/reauth.js';
import { pgConnectionView, removePgConnection, savePgConnection, testPgLogin } from '../../pg-connection/index.js';
import { recheckBlockers } from '../../blockers/office.js';

const NO_STORE = { 'cache-control': 'no-store' };
const ONLY_ADMINS = 'Only admins (operators) can see and change the office’s connections';
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

export const pgConnectionRoutes = {
  pg: {
    prefix: '/api/pg-connection',
    auth: 'session',
    async handle(ctx, { req, res, path: p, session }) {
      if (!ctx.meOf(session.account?.id).admin) return send(res, 403, { error: ONLY_ADMINS });
      const dataDir = ctx.cfg.dataDir;
      if (req.method === 'GET') return p === '/api/pg-connection' ? send(res, 200, pgConnectionView(dataDir), NO_STORE) : send(res, 404, { error: 'Not found' });
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
      if (!sameOrigin(req, ctx.cfg)) return send(res, 403, { error: 'Forbidden' });
      // Through Phone access, changing it needs the password again (testing doesn't).
      if (p !== '/api/pg-connection/test' && refuseStale(ctx, req, res)) return;
      let body: Record<string, unknown> = {};
      try {
        const text = await readBody(req, 16 * 1024);
        body = text ? JSON.parse(text) : {};
      } catch {
        return send(res, 400, { error: 'Bad request' });
      }
      // On the shared password, the name on the page's profile (only ever shown, never trusted).
      const named = str(body.by, 60).replace(/[^\p{L}\p{N} ._'-]/gu, '').trim();
      const who = { name: session.account?.name ?? (named || 'an admin'), id: session.account?.id };
      switch (p) {
        case '/api/pg-connection': {
          const err = await savePgConnection({ host: body.host, port: body.port, user: body.user, password: body.password }, who);
          if (err) return send(res, 400, { error: err });
          // Tested straight away, so the section shows whether it works; an open blocker is re-tested with it.
          const check = await testPgLogin(dataDir);
          recheckBlockers(ctx, 'db-login', `${who.name} saved the login in Connections`);
          return send(res, 200, { ...pgConnectionView(dataDir), check }, NO_STORE);
        }
        case '/api/pg-connection/test': {
          const check = await testPgLogin(dataDir);
          if (check.ok) recheckBlockers(ctx, 'db-login', `${who.name}’s Test login in Connections`);
          return send(res, 200, { ...pgConnectionView(dataDir), check }, NO_STORE);
        }
        case '/api/pg-connection/remove': {
          const err = removePgConnection(who);
          return err ? send(res, 400, { error: err }) : send(res, 200, pgConnectionView(dataDir), NO_STORE);
        }
        default:
          return send(res, 404, { error: 'Not found' });
      }
    },
  },
} satisfies Record<string, Route>;
