import { ORPCError, os } from '@orpc/server';
import type { AuthedContext, LinkContext, ModuleContext } from './types.ts';

const base = os.$context<ModuleContext>();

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
  /** No checks at all. Rarely right: prefer authed/can/link. */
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
};

export { ORPCError };
