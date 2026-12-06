import type { ModuleContext } from '@hct/kernel-sdk';
import { bubblePath } from '@hct/contracts';
import { ORPCError, api } from '@hct/kernel-sdk';
import { and, asc, eq, inArray, isNull } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { MealsSettings, RsvpInput, ThemeInput } from '../shared/index.ts';
import {
  allergiesFor,
  canRemoveItem,
  changed,
  defaultCounts,
  dinnerItem,
  ensureMeal,
  headcount,
  myHousehold,
  saveRsvp,
  settingsOf,
  syncDinner,
  themeNameOf,
  tzOf,
} from './core.ts';
import { dinner } from './dinner.ts';
import { fmtDay, hostOf, isHost } from './lib.ts';
import * as t from './schema.ts';

export { canRemoveItem, ensureMeal };

async function lastServed(ctx: ModuleContext) {
  const plans = await ctx.tx((tx) => tx.select().from(t.plan));
  const ids = plans.filter((p) => p.themeId).map((p) => p.meetingId);
  const meetings = ids.length ? await ctx.meetings.list({ from: new Date(0), includeCancelled: false, limit: 2000 }) : [];
  const date = new Map(meetings.map((m) => [m.id, m.startsAt] as const));
  const now = ctx.now();
  const last = new Map<string, Date>();
  const planned = new Map<string, Date>();
  for (const p of plans) {
    const d = date.get(p.meetingId);
    if (!p.themeId || !d) continue;
    const map = d <= now ? last : planned;
    const cur = map.get(p.themeId);
    if (!cur || d > cur === (map === last)) map.set(p.themeId, d);
  }
  return { last, planned };
}

export const router = {
  settings: {
    get: api.can('meals.manage').handler(async ({ context }) => ({
      settings: await settingsOf(context),
      kinds: await context.meetings.kinds(),
      people: (await context.directory.listPeople({})).map((p) => ({ id: p.id, name: context.directory.displayName(p) })),
    })),
    save: api
      .can('meals.manage')
      .input(MealsSettings)
      .handler(({ context, input }) => context.settings.set(input)),
  },

  /** The next meeting with a meal (the tile's status line). */
  next: api.can('meals.access').handler(async ({ context }) => {
    const s = await settingsOf(context);
    const tz = await tzOf(context);
    const m = (await context.meetings.list({ from: new Date(context.now().getTime() - 6 * 3_600_000) })).find((x) =>
      s.mealKinds.includes(x.kind),
    );
    if (!m) return null;
    const [theme, hc] = await Promise.all([themeNameOf(context, m.id), headcount(context, m.id)]);
    return { id: m.id, day: fmtDay(m.startsAt, tz), theme, headcount: hc.food };
  }),

  meal: api
    .can('meals.access')
    .input(z.object({ meetingId: z.string() }))
    .handler(async ({ context, input }) => {
      const m = await ensureMeal(context, input.meetingId);
      if (!m) throw new ORPCError('NOT_FOUND', { message: 'This meeting has no meal' });
      const tz = await tzOf(context);
      const me = context.user.personId;
      const [plan] = await context.tx((tx) => tx.select().from(t.plan).where(eq(t.plan.meetingId, m.id)));
      const [theme, items, themes] = await Promise.all([
        plan?.themeId
          ? context.tx((tx) =>
              tx
                .select()
                .from(t.theme)
                .where(eq(t.theme.id, plan.themeId as string))
                .then((r) => r[0] ?? null),
            )
          : null,
        context.tx((tx) => tx.select().from(t.item).where(eq(t.item.meetingId, m.id)).orderBy(asc(t.item.position))),
        context.tx((tx) =>
          tx
            .select()
            .from(t.theme)
            .where(and(eq(t.theme.communityId, context.communityId))),
        ),
      ]);
      const host = await hostOf(context, m.id);
      const manage = await context.can('meals.manage');
      const canPick = manage || isHost(host, me);
      const hh = await myHousehold(context, me);
      const claimers = await context.directory.getPeople([...new Set(items.flatMap((i) => (i.claimedBy ? [i.claimedBy] : [])))]);
      const households = await context.directory.listHouseholds();
      const hhName = (pid: string) =>
        households.find((h) => h.members.some((x) => x.personId === pid))?.name ??
        claimers.find((p) => p.id === pid)?.firstName ??
        'Someone';
      const my = hh
        ? await context
            .tx((tx) =>
              tx
                .select()
                .from(t.rsvp)
                .where(and(eq(t.rsvp.meetingId, m.id), eq(t.rsvp.householdId, hh.id))),
            )
            .then((r) => r[0] ?? null)
        : null;
      const people = new Map((await context.directory.getPeople(hh?.members.map((x) => x.personId) ?? [])).map((p) => [p.id, p] as const));
      const hc = await headcount(context, m.id);
      const mineClaimIds = new Set(hh?.members.map((x) => x.personId) ?? [me]);
      return {
        meeting: m,
        day: fmtDay(m.startsAt, tz),
        past: m.endsAt < context.now(),
        host: host ? { name: host.name, address: host.address } : null,
        theme: theme ? { id: theme.id, name: theme.name } : null,
        canPick,
        themes: canPick
          ? themes
              .filter((x) => !x.archivedAt)
              .map((x) => ({ id: x.id, name: x.name }))
              .sort((a, b) => a.name.localeCompare(b.name))
          : [],
        household: hh ? { id: hh.id, name: hh.name } : null,
        rsvp: my ? { answer: my.answer, adults: my.adults, kids3Up: my.kids3Up, kidsUnder3: my.kidsUnder3, guests: my.guests } : null,
        defaults: hh ? defaultCounts(hh, people, m.startsAt, tz) : { adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 },
        headcount: hc,
        dinnerPath: await dinnerPath(context, m.id),
        allergies: await allergiesFor(context, hc.comingHouseholds),
        items: items.map((i) => ({
          id: i.id,
          label: i.label,
          tags: i.tags,
          standing: !!i.standingKey,
          addedByMe: i.addedBy === me,
          claimedBy: i.claimedBy
            ? { personId: i.claimedBy, label: hhName(i.claimedBy), mine: mineClaimIds.has(i.claimedBy), guest: false }
            : i.guestName
              ? { personId: null, label: `${i.guestName} (guest)`, mine: false, guest: true }
              : null,
        })),
        canManage: manage,
      };
    }),

  theme: {
    choose: api
      .can('meals.access')
      .input(z.object({ meetingId: z.string(), themeId: z.string().nullable() }))
      .handler(async ({ context, input }) => {
        const m = await ensureMeal(context, input.meetingId);
        if (!m) throw new ORPCError('NOT_FOUND', { message: 'This meeting has no meal' });
        if (!(await context.can('meals.manage')) && !isHost(await hostOf(context, m.id), context.user.personId))
          throw new ORPCError('FORBIDDEN', { message: 'Only the host or the meal coordinator can pick the theme' });
        await context.tx(async (tx) => {
          await tx.update(t.plan).set({ themeId: input.themeId, chosenBy: context.user.personId }).where(eq(t.plan.meetingId, m.id));
          const items = await tx.select().from(t.item).where(eq(t.item.meetingId, m.id));
          // keep claimed and standing items; replace the unclaimed template items
          const drop = items.filter((i) => !i.standingKey && !i.claimedBy).map((i) => i.id);
          if (drop.length) await tx.delete(t.item).where(inArray(t.item.id, drop));
          if (!input.themeId) return;
          const tpl = await tx.select().from(t.themeItem).where(eq(t.themeItem.themeId, input.themeId)).orderBy(asc(t.themeItem.position));
          const kept = new Set(items.filter((i) => !drop.includes(i.id)).map((i) => i.label.toLowerCase()));
          for (const [n, x] of tpl.entries())
            if (!kept.has(x.label.toLowerCase()))
              await tx
                .insert(t.item)
                .values({ communityId: context.communityId, meetingId: m.id, label: x.label, tags: x.tags, position: 100 + n });
        });
        await syncDinner(context, m);
        await changed(context, m.id, 'Meal theme chosen');
      }),
    list: api.can('meals.manage').handler(async ({ context }) => {
      const [themes, items] = await Promise.all([
        context.tx((tx) => tx.select().from(t.theme)),
        context.tx((tx) => tx.select().from(t.themeItem).orderBy(asc(t.themeItem.position))),
      ]);
      const { last, planned } = await lastServed(context);
      return themes
        .filter((x) => !x.archivedAt)
        .map((x) => ({
          id: x.id,
          name: x.name,
          items: items.filter((i) => i.themeId === x.id).map((i) => ({ label: i.label, tags: i.tags })),
          lastServed: last.get(x.id) ?? null,
          planned: planned.get(x.id) ?? null,
        }))
        .sort((a, b) => (a.lastServed?.getTime() ?? 0) - (b.lastServed?.getTime() ?? 0) || a.name.localeCompare(b.name));
    }),
    save: api
      .can('meals.manage')
      .input(ThemeInput)
      .handler(async ({ context, input }) => {
        await context.tx(async (tx) => {
          let id = input.id;
          if (id) await tx.update(t.theme).set({ name: input.name }).where(eq(t.theme.id, id));
          else id = (await tx.insert(t.theme).values({ communityId: context.communityId, name: input.name }).returning())[0]?.id as string;
          await tx.delete(t.themeItem).where(eq(t.themeItem.themeId, id));
          for (const [position, i] of input.items.entries())
            await tx.insert(t.themeItem).values({ communityId: context.communityId, themeId: id, label: i.label, tags: i.tags, position });
        });
      }),
    archive: api
      .can('meals.manage')
      .input(z.object({ id: z.string() }))
      .handler(({ context, input }) =>
        context.tx((tx) => tx.update(t.theme).set({ archivedAt: context.now() }).where(eq(t.theme.id, input.id))),
      ),
  },

  item: {
    claim: api
      .can('meals.access')
      .input(z.object({ itemId: z.string() }))
      .handler(async ({ context, input }) => {
        const rows = await context.tx((tx) =>
          tx
            .update(t.item)
            .set({ claimedBy: context.user.personId })
            .where(
              and(
                eq(t.item.id, input.itemId),
                eq(t.item.communityId, context.communityId),
                isNull(t.item.claimedBy),
                isNull(t.item.guestName),
              ),
            )
            .returning(),
        );
        if (!rows.length) throw new ORPCError('CONFLICT', { message: 'Someone else just claimed this' });
      }),
    unclaim: api
      .can('meals.access')
      .input(z.object({ itemId: z.string() }))
      .handler(async ({ context, input }) => {
        const [it] = await context.tx((tx) => tx.select().from(t.item).where(eq(t.item.id, input.itemId)));
        if (!it || (!it.claimedBy && !it.guestName)) return;
        if (!it.claimedBy) {
          if (!(await context.can('meals.manage')))
            throw new ORPCError('FORBIDDEN', { message: 'Only the meal coordinator can remove a guest claim' });
          await context.tx((tx) => tx.update(t.item).set({ guestName: null }).where(eq(t.item.id, input.itemId)));
          return;
        }
        const hh = await myHousehold(context, context.user.personId);
        const sameHousehold = !!hh?.members.some((x) => x.personId === it.claimedBy);
        if (it.claimedBy !== context.user.personId && !sameHousehold && !(await context.can('meals.manage')))
          throw new ORPCError('FORBIDDEN', { message: 'You can only change your own claim' });
        await context.tx((tx) => tx.update(t.item).set({ claimedBy: null }).where(eq(t.item.id, input.itemId)));
      }),
    add: api
      .can('meals.access')
      .input(z.object({ meetingId: z.string(), label: z.string().min(1).max(80), claim: z.boolean().default(true) }))
      .handler(async ({ context, input }) => {
        if (!(await ensureMeal(context, input.meetingId))) throw new ORPCError('NOT_FOUND', { message: 'This meeting has no meal' });
        await context.tx(async (tx) => {
          const n = (await tx.select().from(t.item).where(eq(t.item.meetingId, input.meetingId))).length;
          await tx.insert(t.item).values({
            communityId: context.communityId,
            meetingId: input.meetingId,
            label: input.label,
            claimedBy: input.claim ? context.user.personId : null,
            addedBy: context.user.personId,
            position: 200 + n,
          });
        });
      }),
    remove: api
      .can('meals.access')
      .input(z.object({ itemId: z.string() }))
      .handler(async ({ context, input }) => {
        const [it] = await context.tx((tx) => tx.select().from(t.item).where(eq(t.item.id, input.itemId)));
        if (!it) return;
        const host = await hostOf(context, it.meetingId);
        if (
          !canRemoveItem(
            { addedBy: it.addedBy, standing: !!it.standingKey },
            context.user.personId,
            isHost(host, context.user.personId),
            await context.can('meals.manage'),
          )
        )
          throw new ORPCError('FORBIDDEN', { message: 'Only the host, the meal coordinator or whoever added this can remove it' });
        await context.tx((tx) => tx.delete(t.item).where(eq(t.item.id, input.itemId)));
      }),
  },

  rsvp: {
    set: api
      .can('meals.access')
      .input(RsvpInput.extend({ meetingId: z.string() }))
      .handler(async ({ context, input }) => {
        const hh = await myHousehold(context, context.user.personId);
        if (!hh) throw new ORPCError('BAD_REQUEST', { message: 'You are not in a household' });
        await saveRsvp(context, input.meetingId, hh, context.user.personId, input);
      }),
  },

  guest: {
    /** The meal coordinator (or an admin) removes a guest's RSVP, and the claims that guest made. */
    remove: api
      .can('meals.manage')
      .input(z.object({ id: z.string() }))
      .handler(async ({ context, input }) => {
        await context.tx(async (tx) => {
          const [g] = await tx.select().from(t.guestRsvp).where(eq(t.guestRsvp.id, input.id));
          if (!g) return;
          await tx.delete(t.guestRsvp).where(eq(t.guestRsvp.id, g.id));
          await tx
            .update(t.item)
            .set({ guestName: null })
            .where(and(eq(t.item.meetingId, g.meetingId), eq(t.item.guestName, g.name)));
        });
      }),
  },

  dinner,

  dietary: {
    household: api
      .can('meals.access')
      .input(z.object({ all: z.boolean().default(false) }).default({ all: false }))
      .handler(async ({ context, input }) => {
        const all = input.all;
        const me = context.user.personId;
        const hh = await myHousehold(context, me);
        const households = await context.directory.listHouseholds();
        const rows = await context.tx((tx) => tx.select().from(t.dietary));
        const people = await context.directory.getPeople(households.flatMap((h) => h.members.map((m) => m.personId)));
        const manage = await context.can('meals.manage');
        return people
          .filter((p) => all || hh?.members.some((m) => m.personId === p.id) || p.id === me)
          .map((p) => {
            const r = rows.find((x) => x.personId === p.id);
            const h = households.find((x) => x.members.some((m) => m.personId === p.id));
            return {
              personId: p.id,
              name: context.directory.displayName(p),
              household: h?.name ?? '',
              allergies: r?.allergies ?? [],
              note: r?.note ?? '',
              editable: manage || !!hh?.members.some((m) => m.personId === p.id) || p.id === me,
            };
          })
          .filter((p) => !all || p.allergies.length || p.note || true)
          .sort((a, b) => a.name.localeCompare(b.name));
      }),
    set: api
      .can('meals.access')
      .input(z.object({ personId: z.string(), allergies: z.array(z.string()), note: z.string().max(300) }))
      .handler(async ({ context, input }) => {
        const hh = await myHousehold(context, context.user.personId);
        const ok =
          input.personId === context.user.personId ||
          !!hh?.members.some((m) => m.personId === input.personId) ||
          (await context.can('meals.manage'));
        if (!ok) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
        if (!(await context.directory.getPerson(input.personId))) throw new ORPCError('NOT_FOUND', { message: 'Person not found' });
        await context.tx((tx) =>
          tx
            .insert(t.dietary)
            .values({ personId: input.personId, communityId: context.communityId, allergies: input.allergies, note: input.note || null })
            .onConflictDoUpdate({
              target: [t.dietary.communityId, t.dietary.personId],
              set: { allergies: input.allergies, note: input.note || null },
            }),
        );
      }),
  },
};

async function dinnerPath(ctx: ModuleContext, meetingId: string) {
  const item = await dinnerItem(ctx, meetingId);
  const { pageSlug } = await ctx.community();
  return item ? bubblePath(pageSlug, item.id) : null;
}
