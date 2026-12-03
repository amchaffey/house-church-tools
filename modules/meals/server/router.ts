import type { MeetingSummary } from '@hct/contracts';
import type { Household, ModuleContext } from '@hct/kernel-sdk';
import { ORPCError, api } from '@hct/kernel-sdk';
import { and, asc, eq, inArray, isNull } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { type Counts, MealsSettings, RsvpInput, ThemeInput, ageOn } from '../shared/index.ts';
import { fmtDay, hasCommunion, hasMeal, hostOf, isHost } from './lib.ts';
import * as t from './schema.ts';

const settingsOf = (ctx: ModuleContext) => ctx.settings.get<MealsSettings>();
const tzOf = async (ctx: ModuleContext) => (await ctx.community()).timezone;
const changed = (ctx: ModuleContext, meetingId: string, reason: string) =>
  ctx.tx((tx) => ctx.events.publish(tx, 'meeting.changed', { meetingIds: [meetingId], reason }));

/** The meeting, if it has a meal. Creates the plan row and the standing communion items the first time. */
export async function ensureMeal(ctx: ModuleContext, meetingId: string): Promise<MeetingSummary | null> {
  const m = await ctx.meetings.get(meetingId);
  const s = await settingsOf(ctx);
  if (!m || m.status === 'cancelled' || !hasMeal(s, m.kind)) return null;
  await ctx.tx(async (tx) => {
    await tx.insert(t.plan).values({ communityId: ctx.communityId, meetingId }).onConflictDoNothing();
    if (!hasCommunion(s, m.kind)) return;
    const have = await tx.select().from(t.item).where(eq(t.item.meetingId, meetingId));
    for (const [i, c] of s.communion.entries()) {
      if (have.some((x) => x.standingKey === c.key)) continue;
      await tx
        .insert(t.item)
        .values({ communityId: ctx.communityId, meetingId, label: c.label, standingKey: c.key, claimedBy: c.defaultPersonId, position: i });
    }
  });
  return m;
}

/** Counts a household would send by default, from birthdays on the meeting date. */
function defaultCounts(h: Household, people: Map<string, { birthday: string | null }>, on: Date, tz: string): Counts {
  let adults = 0;
  let kids3Up = 0;
  let kidsUnder3 = 0;
  for (const m of h.members) {
    if (m.role === 'adult') adults++;
    else {
      const b = people.get(m.personId)?.birthday;
      if (b && ageOn(b, on, tz) < 3) kidsUnder3++;
      else kids3Up++;
    }
  }
  return { adults, kids3Up, kidsUnder3, guests: 0 };
}

async function headcount(ctx: ModuleContext, meetingId: string) {
  const rows = await ctx.tx((tx) => tx.select().from(t.rsvp).where(eq(t.rsvp.meetingId, meetingId)));
  const yes = rows.filter((r) => r.answer === 'yes');
  const households = await ctx.directory.listHouseholds();
  const answered = new Set(rows.map((r) => r.householdId));
  const sum = (k: 'adults' | 'kids3Up' | 'kidsUnder3' | 'guests') => yes.reduce((n, r) => n + r[k], 0);
  const adults = sum('adults');
  const kids3Up = sum('kids3Up');
  const guests = sum('guests');
  return {
    food: adults + kids3Up + guests,
    adults,
    kids3Up,
    kidsUnder3: sum('kidsUnder3'),
    guests,
    coming: yes.length,
    declined: rows.length - yes.length,
    noReply: households.filter((h) => !answered.has(h.id) && h.members.some((m) => m.role === 'adult')).map((h) => h.name),
    comingHouseholds: yes.map((r) => r.householdId),
  };
}

async function allergiesFor(ctx: ModuleContext, householdIds: string[]) {
  if (!householdIds.length) return [];
  const households = (await ctx.directory.listHouseholds()).filter((h) => householdIds.includes(h.id));
  const ids = households.flatMap((h) => h.members.map((m) => m.personId));
  const [people, rows] = await Promise.all([
    ctx.directory.getPeople(ids),
    ids.length ? ctx.tx((tx) => tx.select().from(t.dietary).where(inArray(t.dietary.personId, ids))) : [],
  ]);
  const name = new Map(people.map((p) => [p.id, p.firstName] as const));
  const by = new Map<string, string[]>();
  const notes: { name: string; note: string }[] = [];
  for (const r of rows) {
    for (const a of r.allergies) by.set(a, [...(by.get(a) ?? []), name.get(r.personId) ?? 'Someone']);
    if (r.note) notes.push({ name: name.get(r.personId) ?? 'Someone', note: r.note });
  }
  return { groups: [...by.entries()].map(([allergy, names]) => ({ allergy, names })), notes };
}

async function myHousehold(ctx: ModuleContext, personId: string) {
  return ctx.directory.householdOfPerson(personId);
}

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

  month: api
    .can('meals.access')
    .input(z.object({ from: z.date().optional(), to: z.date().optional() }).default({}))
    .handler(async ({ context, input }) => {
      const s = await settingsOf(context);
      const tz = await tzOf(context);
      const now = context.now();
      const from = input.from ?? new Date(now.getTime() - 6 * 3_600_000);
      const to = input.to ?? new Date(from.getTime() + 35 * 86_400_000);
      const meetings = (await context.meetings.list({ from, to })).filter((m) => hasMeal(s, m.kind));
      const ids = meetings.map((m) => m.id);
      const [plans, items, rsvps, themes] = await Promise.all([
        ids.length ? context.tx((tx) => tx.select().from(t.plan).where(inArray(t.plan.meetingId, ids))) : [],
        ids.length ? context.tx((tx) => tx.select().from(t.item).where(inArray(t.item.meetingId, ids))) : [],
        ids.length ? context.tx((tx) => tx.select().from(t.rsvp).where(inArray(t.rsvp.meetingId, ids))) : [],
        context.tx((tx) => tx.select().from(t.theme)),
      ]);
      const me = context.user.personId;
      const hh = await myHousehold(context, me);
      const out = [];
      for (const m of meetings) {
        const mi = items.filter((i) => i.meetingId === m.id);
        const host = await hostOf(context, m.id);
        const rs = rsvps.filter((r) => r.meetingId === m.id && r.answer === 'yes');
        const mine = rsvps.find((r) => r.meetingId === m.id && r.householdId === hh?.id);
        out.push({
          id: m.id,
          day: fmtDay(m.startsAt, tz),
          startsAt: m.startsAt,
          host: host?.name ?? null,
          theme: themes.find((x) => x.id === plans.find((p) => p.meetingId === m.id)?.themeId)?.name ?? null,
          headcount: rs.reduce((n, r) => n + r.adults + r.kids3Up + r.guests, 0),
          itemsClaimed: mi.filter((i) => i.claimedBy).length,
          itemsTotal: mi.length,
          myAnswer: mine?.answer ?? null,
          myClaims: mi.filter((i) => i.claimedBy === me).length,
        });
      }
      return out;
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
        allergies: await allergiesFor(context, hc.comingHouseholds),
        items: items.map((i) => ({
          id: i.id,
          label: i.label,
          tags: i.tags,
          standing: !!i.standingKey,
          addedByMe: i.addedBy === me,
          claimedBy: i.claimedBy ? { personId: i.claimedBy, label: hhName(i.claimedBy), mine: mineClaimIds.has(i.claimedBy) } : null,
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
            .where(and(eq(t.item.id, input.itemId), eq(t.item.communityId, context.communityId), isNull(t.item.claimedBy)))
            .returning(),
        );
        if (!rows.length) throw new ORPCError('CONFLICT', { message: 'Someone else just claimed this' });
      }),
    unclaim: api
      .can('meals.access')
      .input(z.object({ itemId: z.string() }))
      .handler(async ({ context, input }) => {
        const [it] = await context.tx((tx) => tx.select().from(t.item).where(eq(t.item.id, input.itemId)));
        if (!it?.claimedBy) return;
        const hh = await myHousehold(context, context.user.personId);
        const sameHousehold = !!hh?.members.some((x) => x.personId === it.claimedBy);
        if (it.claimedBy !== context.user.personId && !sameHousehold && !(await context.can('meals.manage')))
          throw new ORPCError('FORBIDDEN', { message: 'Not your claim' });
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
    mine: api
      .can('meals.access')
      .input(z.object({ meetingId: z.string() }))
      .handler(async ({ context, input }) => {
        const m = await context.meetings.get(input.meetingId);
        const s = await settingsOf(context);
        if (!m || m.status === 'cancelled' || !hasMeal(s, m.kind)) return { hasMeal: false as const };
        const hh = await myHousehold(context, context.user.personId);
        const row = hh
          ? await context
              .tx((tx) =>
                tx
                  .select()
                  .from(t.rsvp)
                  .where(and(eq(t.rsvp.meetingId, m.id), eq(t.rsvp.householdId, hh.id))),
              )
              .then((r) => r[0] ?? null)
          : null;
        return { hasMeal: true as const, hasHousehold: !!hh, answer: row?.answer ?? null };
      }),
    set: api
      .can('meals.access')
      .input(RsvpInput.extend({ meetingId: z.string() }))
      .handler(async ({ context, input }) => {
        const hh = await myHousehold(context, context.user.personId);
        if (!hh) throw new ORPCError('BAD_REQUEST', { message: 'You are not in a household' });
        await saveRsvp(context, input.meetingId, hh, context.user.personId, input);
      }),
  },

  link: {
    rsvpInfo: api.link('rsvp').handler(async ({ context }) => {
      const meetingId = context.link.item ?? '';
      const m = await context.meetings.get(meetingId);
      const s = await settingsOf(context);
      if (!m || !hasMeal(s, m.kind)) return { found: false as const };
      const hh = await myHousehold(context, context.link.personId);
      const people = new Map((await context.directory.getPeople(hh?.members.map((x) => x.personId) ?? [])).map((p) => [p.id, p] as const));
      const row = hh
        ? await context
            .tx((tx) =>
              tx
                .select()
                .from(t.rsvp)
                .where(and(eq(t.rsvp.meetingId, m.id), eq(t.rsvp.householdId, hh.id))),
            )
            .then((r) => r[0] ?? null)
        : null;
      const items = await context.tx((tx) => tx.select().from(t.item).where(eq(t.item.meetingId, m.id)));
      return {
        found: true as const,
        meetingId: m.id,
        day: fmtDay(m.startsAt, await tzOf(context)),
        past: m.startsAt < context.now(),
        cancelled: m.status === 'cancelled',
        household: hh?.name ?? null,
        answer: (context.link.data?.answer as 'yes' | 'no' | undefined) ?? null,
        current: row
          ? { answer: row.answer, adults: row.adults, kids3Up: row.kids3Up, kidsUnder3: row.kidsUnder3, guests: row.guests }
          : null,
        defaults: hh ? defaultCounts(hh, people, m.startsAt, await tzOf(context)) : { adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 },
        openItems: items.filter((i) => !i.claimedBy).map((i) => i.label),
        headcount: (await headcount(context, m.id)).food,
      };
    }),
    rsvp: api
      .link('rsvp')
      .input(RsvpInput)
      .handler(async ({ context, input }) => {
        const meetingId = context.link.item ?? '';
        const m = await context.meetings.get(meetingId);
        if (!m || m.startsAt < context.now()) throw new ORPCError('BAD_REQUEST', { message: 'That meeting has already started' });
        const hh = await myHousehold(context, context.link.personId);
        if (!hh) throw new ORPCError('BAD_REQUEST', { message: 'No household found' });
        await saveRsvp(context, meetingId, hh, context.link.personId, input);
        return { ok: true as const };
      }),
  },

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

async function saveRsvp(ctx: ModuleContext, meetingId: string, hh: Household, personId: string, input: Counts & { answer: 'yes' | 'no' }) {
  if (input.answer === 'yes' && input.adults + input.kids3Up + input.kidsUnder3 + input.guests === 0)
    throw new ORPCError('BAD_REQUEST', { message: "Add at least one person, or choose Can't make it" });
  if (!(await ensureMeal(ctx, meetingId))) throw new ORPCError('NOT_FOUND', { message: 'This meeting has no meal' });
  const counts =
    input.answer === 'yes'
      ? { adults: input.adults, kids3Up: input.kids3Up, kidsUnder3: input.kidsUnder3, guests: input.guests }
      : { adults: 0, kids3Up: 0, kidsUnder3: 0, guests: 0 };
  await ctx.tx((tx) =>
    tx
      .insert(t.rsvp)
      .values({ communityId: ctx.communityId, meetingId, householdId: hh.id, answer: input.answer, ...counts, answeredBy: personId })
      .onConflictDoUpdate({
        target: [t.rsvp.meetingId, t.rsvp.householdId],
        set: { answer: input.answer, ...counts, answeredBy: personId, answeredAt: ctx.now() },
      }),
  );
}

/** Only the host, the meal coordinator or the person who added an item can delete it; standing communion items are edited in settings. */
export function canRemoveItem(item: { addedBy: string | null; standing: boolean }, me: string, host: boolean, manage: boolean) {
  if (item.standing) return false;
  return manage || host || item.addedBy === me;
}

export { allergiesFor, headcount };
