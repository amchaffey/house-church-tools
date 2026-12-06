import { timingSafeEqual } from 'node:crypto';
import { type Kernel, kernelRouter } from '@hct/kernel';
import { evaluateCan, pagePath, reservedSlugs } from '@hct/contracts';
import { appVersion, effectiveMode, loadGrants } from '@hct/kernel';
import { RPCHandler } from '@orpc/server/fetch';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import { community, eq, person } from '@hct/kernel-sdk/db';

import { THEME_SCRIPT_HASH } from './csp.ts';

const NO_COMMUNITY = '00000000-0000-0000-0000-000000000000';

export function createApp(kernel: Kernel, opts: { webDist?: string; serveStatic?: (o: { root: string }) => MiddlewareHandler } = {}) {
  const app = new Hono();
  const prod = kernel.env.NODE_ENV === 'production';

  const reserved = reservedSlugs(kernel.registry.ids());

  app.use('*', async (c, next) => {
    await next();
    const h = c.res.headers;
    h.set('X-Content-Type-Options', 'nosniff');
    h.set('X-Frame-Options', 'DENY');
    h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    // Anything HTML the app itself does not own (the SPA fallback for /<slug> and /<slug>/<itemId>) is a house church page.
    const first = c.req.path.split('/')[1] ?? '';
    if (first && !reserved.has(first) && h.get('Content-Type')?.startsWith('text/html')) h.set('X-Robots-Tag', 'noindex');
    h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    h.set(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self' '${THEME_SCRIPT_HASH}'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
    );
    if (prod) h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  });

  app.get('/health', async (c) => {
    try {
      await kernel.db.execute(sql`select 1`);
      return c.json({ ok: true, ...appVersion(kernel.env) });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  /**
   * A problem report's screenshot. The address holds a random 128-bit key and appears only inside the (private) GitHub issue.
   * Registered before the built SPA below so the single-page fallback cannot answer it.
   */
  app.get('/f/:file', async (c) => {
    const m = /^([A-Za-z0-9_-]{22})\.jpg$/.exec(c.req.param('file'));
    const image = m ? await kernel.feedback.screenshot(m[1]!) : null;
    if (!image) return c.text('Not found', 404, { 'X-Robots-Tag': 'noindex' });
    return c.body(new Uint8Array(image), 200, {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Robots-Tag': 'noindex',
    });
  });

  /** Hourly wake-up from the scheduled Fly machine: runs every module's idempotent sweeps. */
  app.post('/internal/wake', async (c) => {
    const secret = kernel.env.WAKE_SECRET;
    if (!secret) return c.json({ message: 'Not found' }, 404);
    const given = Buffer.from(c.req.header('x-wake-secret') ?? '');
    const want = Buffer.from(secret);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return c.json({ message: 'Not found' }, 404);
    // A sweep can outlast Bun's idle timeout: switch it off for this request.
    (c.env as { timeout?: (req: Request, s: number) => void } | undefined)?.timeout?.(c.req.raw, 0);
    await kernel.sweep();
    return c.json({ ok: true });
  });

  // Installing from a house church page opens that page: its own manifest (the page links to it).
  app.get('/api/page/:slug/manifest.webmanifest', async (c) => {
    const [row] = await kernel.db
      .select({ name: community.name, slug: community.pageSlug })
      .from(community)
      .where(eq(community.pageSlug, c.req.param('slug')));
    if (!row) return c.json({ message: 'Not found' }, 404);
    return c.body(
      JSON.stringify({
        name: row.name,
        short_name: row.name.slice(0, 12),
        description: `${row.name}: meetings, songs, dinner and more`,
        theme_color: '#24508F',
        background_color: '#FAFAF9',
        display: 'standalone',
        start_url: pagePath(row.slug),
        scope: '/',
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      }),
      200,
      { 'Content-Type': 'application/manifest+json' },
    );
  });

  app.on(['GET', 'POST'], '/api/auth/*', (c) => kernel.auth.handler(c.req.raw));

  const kernelRpc = new RPCHandler(kernelRouter);
  app.all('/api/kernel/*', async (c) => {
    const user = await kernel.sessionFromHeaders(c.req.raw.headers);
    const { matched, response } = await kernelRpc.handle(c.req.raw, { prefix: '/api/kernel', context: { kernel, user } });
    return matched ? c.newResponse(response.body, response) : c.json({ message: 'Not found' }, 404);
  });

  // Each module's oRPC router at /api/<id>
  for (const m of kernel.registry.modules.values()) {
    if (!m.api) continue;
    const rpc = new RPCHandler(m.api);
    app.all(`/api/${m.id}/*`, async (c) => {
      const headers = c.req.raw.headers;
      const user = await kernel.sessionFromHeaders(headers);
      // What page procedures (api.page) need to know about the request: who is signed in (any house church), a signed link, the IP.
      const request = {
        user,
        linkToken: headers.get('x-link-token') ?? headers.get('x-hct-link'),
        ip: (headers.get('fly-client-ip') ?? headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim(),
      };
      let ctx: ReturnType<Kernel['context']> | null = null;
      // A valid signed link for THIS module is always honoured (alongside any session): ctx.link is set, and the person must be
      // active, in an active house church that has the module switched on and in Test or Live. It is not a login: ctx.user is
      // only set when the session user belongs to the same house church as the link's person.
      const token = headers.get('x-hct-link');
      const link = token ? kernel.verifyLink(token) : null;
      if (link && link.module === m.id) {
        const [row] = await kernel.db
          .select({ p: person, c: community })
          .from(person)
          .innerJoin(community, eq(community.id, person.communityId))
          .where(eq(person.id, link.personId));
        if (row && !row.p.archivedAt && !row.c.archivedAt && (await kernel.linkModuleAvailable(row.c.id, m.id))) {
          const modes = await kernel.releaseModes();
          ctx = kernel.context({
            moduleId: m.id,
            communityId: row.c.id,
            user: user && user.communityId === row.c.id ? user : null,
            link,
            mode: effectiveMode(m.id, modes.get(m.id)),
            request,
          });
        }
      }
      if (!ctx && user?.communityId) {
        const visible = await kernel.visibleModules(user.communityId, user.isDeveloper);
        const grants = await loadGrants(kernel.db, user.personId, user.communityId);
        if (visible.has(m.id) && evaluateCan(grants, `${m.id}.access`))
          ctx = kernel.context({ moduleId: m.id, communityId: user.communityId, user, mode: visible.get(m.id), request });
      }
      // Anyone may call page procedures (api.page) of a module that is on the page: the kernel resolves the house church from the
      // slug and checks who may see the item. Everything else gets a stand-in context with no user, which the other builders refuse.
      if (!ctx) ctx = kernel.context({ moduleId: m.id, communityId: NO_COMMUNITY, request, pageOnly: true });
      const { matched, response } = await rpc.handle(c.req.raw, { prefix: `/api/${m.id}`, context: ctx });
      return matched ? c.newResponse(response.body, response) : c.json({ message: 'Not found' }, 404);
    });
  }

  // Built SPA
  const dist = opts.webDist;
  if (dist && existsSync(dist) && opts.serveStatic) {
    app.use('/*', opts.serveStatic({ root: dist }));
    app.get('*', async (c) => {
      if (c.req.path.startsWith('/api/')) return c.json({ message: 'Not found' }, 404);
      return c.html(await readFile(`${dist}/index.html`, 'utf8'));
    });
  }
  return app;
}
