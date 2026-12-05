import { ORPCError, os } from '@orpc/server';
import type { AuthedContext, LinkContext, ModuleContext, PageContext } from './types.ts';
import { z } from 'zod';

const rawBase = os.$context<ModuleContext>();
const base = rawBase.use(async ({ context, next }) => {
  if (context.pageOnly) throw new ORPCError('NOT_FOUND', { message: 'Not available to you' });
  return next({});
});

/** Every page procedure's input carries these two. */
export const PageInput = z.object({ slug: z.string().min(1).max(100), itemId: z.string().min(1).max(100) });

const authed = base.use(async ({ context, next }) => {
  if (!context.user) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in required' });
  return next({ context: { user: context.user } as Pick<AuthedContext, 'user'> });
});

/**
 * Procedure builders for module routers. Import `api` and start every procedure from it:
 *
 *   export const router = {
 *     list: api.can('prayer.access').handler(async ({ context }) => ...),
 *     add:  api.can('prayer.request.manage').input(z.object({...})).handler(...),
 *   };
 */
export const api = {
  /** No checks at all. Rarely right: prefer authed/can/link/page. */
  base,
  /** Signed-in user (with a community) required. */
  authed,
  /**
   * Signed-in user holding `permission`. `scope` optionally derives a scope key from the input
   * (e.g. the schedule type id): the user then needs the permission for that scope (or unscoped).
   *
   * ORDER: the permission check runs BEFORE `.input(...)` validation, so `scope` receives the RAW, unvalidated input
   * (possibly undefined or the wrong shape). Read it defensively (`(i) => i?.scheduleKey`); if `scope` throws, the request is
   * refused with FORBIDDEN. Never trust a scope derived from the input beyond this gate: re-check inside the handler with the
   * validated input when the real scope depends on a stored record (`await context.assertCan(permission, record.scheduleKey)`).
   */
  can: (permission: string, opts?: { scope?: (input: any) => string | undefined }) =>
    authed.use(async ({ context, next }, input) => {
      let scope: string | undefined;
      try {
        scope = opts?.scope?.(input);
      } catch {
        throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      }
      if (!(await context.can(permission, scope))) {
        throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      }
      return next({});
    }),
  /**
   * A request carrying a valid signed action link (header `x-hct-link`) for this module and `action`.
   * No session needed: `context.link` is the verified person/item. Do exactly the link's one thing.
   */
  link: (action: string) =>
    base.use(async ({ context, next }) => {
      const l = context.link;
      if (!l || l.module !== context.moduleId || l.action !== action) {
        throw new ORPCError('FORBIDDEN', { message: 'This link cannot do that' });
      }
      return next({ context: { link: l } as Pick<LinkContext, 'link'> });
    }),
  /**
   * A procedure a house church page bubble calls (`pageItems[kind].Page`). Input always includes `{ slug, itemId }` (add your own
   * fields with `.input(PageInput.extend({...}))`; the builder already requires those two). The kernel loads the house church by
   * slug and the item (it must belong to your module and be of `kind`), works out who is looking (signed-in session, else a signed
   * link in header `x-link-token` naming your module and this item, else anonymous) and refuses unless the item is visible to them:
   * NOT_FOUND for a missing, expired or switched-off item, UNAUTHORIZED for a visitor on a Members item. Your handler gets
   * `context.viewer = { personId, via: 'session' | 'token' | 'anon', member }`, `context.item` and a ModuleContext for that house church.
   *
   * `write: true` also needs `viewer.personId` (a member by session or token), unless `guest: true`: then anonymous visitors may write
   * too (only when the item is switched to Anyone), limited to 20 writes per IP address per 10 minutes. Never trust ids from the input
   * beyond the item: do exactly what the item allows.
   */
  page: (kind: string, opts: { write?: boolean; guest?: boolean } = {}) =>
    rawBase.use(async ({ context, next }, input) => {
      const parsed = PageInput.safeParse(input);
      if (!parsed.success) throw new ORPCError('BAD_REQUEST', { message: 'A page procedure needs slug and itemId' });
      const r = await context.pageAccess.resolve(parsed.data, { kind, write: opts.write === true, guest: opts.guest === true });
      return next({ context: { ...r.ctx, viewer: r.viewer, item: r.item } as PageContext });
    }),
};

export { ORPCError };
