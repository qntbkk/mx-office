// The 3D view (/office3d, client/office3d.ts): the project's floor in three dimensions, reached from the
// 2D Office view's ⋯ View in 3D. Its page only; it reads the office over the same socket as the 2D view.

import path from 'node:path';
import { serveFile } from '../static.js';
import type { Route } from '../router.js';

export const office3dRoutes = {
  /** The page, behind the sign-in like the other views, and never cached, so a new version is picked up at once. */
  page: { path: ['/office3d', '/office3d.html'], auth: 'session', handle: (ctx, { res }) => serveFile(res, path.join(ctx.publicDir, 'office3d.html'), false) },
} satisfies Record<string, Route>;
