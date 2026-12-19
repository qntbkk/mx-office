// 🧰 The office's tool memory (server/tool-memory/): GET /api/tool-memory is every remembered install, office-wide, and
// the installer cache's size (the setup panel's Remembered tools section); POST /api/tool-memory/forget takes one off
// the list and deletes its cached installer, admins only and from the office's own pages. Nothing secret is ever in an
// answer (what is kept was scrubbed when recorded).

import type { Route } from '../router.js';
import { readBody, sameOrigin, send } from '../util.js';
import { forgetTool, toolMemoryDeps, toolMemoryView } from '../../tool-memory/index.js';

export const toolMemoryRoutes = {
  memory: {
    path: ['/api/tool-memory', '/api/tool-memory/forget'],
    auth: 'session',
    async handle(ctx, { req, res, path: p, session }) {
      const admin = ctx.meOf(session.account?.id).admin;
      const d = toolMemoryDeps(ctx);
      if (p === '/api/tool-memory') {
        if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
        return send(res, 200, { ...toolMemoryView(d), admin });
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
      if (!sameOrigin(req, ctx.cfg)) return send(res, 403, { error: 'Forbidden' });
      if (!admin) return send(res, 403, { error: 'Only admins (operators) can forget a remembered tool: it deletes its cached installer' });
      let key = '';
      try {
        const text = await readBody(req, 4 * 1024);
        const b = text ? (JSON.parse(text) as { key?: unknown }) : {};
        key = typeof b.key === 'string' ? b.key.slice(0, 300) : '';
      } catch {
        return send(res, 400, { error: 'Bad request' });
      }
      if (!key) return send(res, 400, { error: 'Say which one: key' });
      const gone = await forgetTool(d, key, { name: session.account?.name ?? 'an admin', id: session.account?.id });
      if (!gone) return send(res, 404, { error: 'The office doesn’t remember that one' });
      return send(res, 200, { ...toolMemoryView(d), admin });
    },
  },
} satisfies Record<string, Route>;
