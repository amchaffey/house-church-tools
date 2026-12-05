import type { ModuleContext } from '@hct/kernel-sdk';
import { and, desc, eq } from '@hct/kernel-sdk/db';
import { askedAgo, todayIn } from './schedule.ts';
import { request } from './schema.ts';

/** Open requests, newest first. */
export async function openRequests(ctx: ModuleContext, limit = 200) {
  return ctx.tx((tx) =>
    tx
      .select()
      .from(request)
      .where(and(eq(request.communityId, ctx.communityId), eq(request.status, 'open')))
      .orderBy(desc(request.askedOn), desc(request.createdAt))
      .limit(limit),
  );
}

/** "3 open requests" */
export const requestsSubtitle = (n: number) => `${n} open ${n === 1 ? 'request' : 'requests'}`;

/** One Prayer requests button while Prayer is on. Idempotent: the sweep and every change to a request call it. */
export async function syncRequestsPage(ctx: ModuleContext): Promise<void> {
  const open = await ctx.tx(
    async (tx) =>
      (
        await tx
          .select({ id: request.id })
          .from(request)
          .where(and(eq(request.communityId, ctx.communityId), eq(request.status, 'open')))
      ).length,
  );
  await ctx.page.publish({
    key: 'requests',
    kind: 'requests',
    title: 'Prayer requests',
    subtitle: requestsSubtitle(open),
    section: 'always',
  });
}

/** The bubble's list: who it is for, the words, and how long ago. */
export async function requestsView(ctx: ModuleContext) {
  const rows = await openRequests(ctx);
  const { timezone } = await ctx.community();
  const today = todayIn(timezone, ctx.now());
  const people = new Map((await ctx.directory.getPeople([...new Set(rows.map((r) => r.personId))])).map((p) => [p.id, p] as const));
  return rows.map((r) => {
    const p = people.get(r.personId);
    return {
      id: r.id,
      name: p ? ctx.directory.displayName(p) : 'Someone',
      body: r.body,
      askedOn: r.askedOn,
      askedAgo: askedAgo(r.askedOn, today),
    };
  });
}
