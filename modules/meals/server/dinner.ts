import type { ModuleContext, PageContext } from '@hct/kernel-sdk';
import { ORPCError, PageInput, api } from '@hct/kernel-sdk';
import { and, asc, eq, isNull } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { Counts } from '../shared/index.ts';
import { allergiesFor, defaultCounts, ensureMeal, headcount, myHousehold, saveRsvp, tzOf } from './core.ts';
import { fmtDay, hostOf } from './lib.ts';
import * as t from './schema.ts';

/** A guest types their name once; the same name (ignoring case and extra spaces) is the same guest. */
const GuestName = z
  .string()
  .transform((v) => v.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(1, 'Add your name').max(60));

const same = (a: string | null, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

/** The meeting this Dinner item is bound to (never taken from the input). Writes need it to still be on. */
async function meetingOf(ctx: PageContext, opts: { write: boolean }) {
  const id = ctx.item.meetingId;
  const m = id ? await ensureMeal(ctx, id) : null;
  if (!m) throw new ORPCError('NOT_FOUND', { message: 'This meeting has no meal' });
  if (opts.write && m.endsAt < ctx.now()) throw new ORPCError('BAD_REQUEST', { message: 'This meeting has already happened' });
  return m;
}

const memberIds = async (ctx: ModuleContext, personId: string | null) =>
  new Set(personId ? ((await myHousehold(ctx, personId))?.members.map((x) => x.personId) ?? [personId]) : []);

const PersonCounts = Counts.omit({ guests: true });

/**
 * The Dinner bubble on the house church page: one RSVP and claim screen for members (session or signed link) and, when Meals is set to
 * Anyone, guests. Guests never get allergies or other guests' names. Ids in the input are checked against this item's meeting.
 */
export const dinner = {
  /** `name`: a guest's own name (kept on their phone), so their claims come back as theirs. Other guests' names never go to guests. */
  get: api
    .page('dinner')
    .input(PageInput.extend({ name: GuestName.optional() }))
    .handler(async ({ context, input }) => {
      const m = await meetingOf(context, { write: false });
      const tz = await tzOf(context);
      const { viewer } = context;
      const member = viewer.member;
      const [items, hc, host] = await Promise.all([
        context.tx((tx) => tx.select().from(t.item).where(eq(t.item.meetingId, m.id)).orderBy(asc(t.item.position))),
        headcount(context, m.id),
        hostOf(context, m.id),
      ]);
      const hh = viewer.personId ? await myHousehold(context, viewer.personId) : null;
      const households = await context.directory.listHouseholds();
      const mineIds = await memberIds(context, viewer.personId);
      const people = new Map((await context.directory.getPeople(hh?.members.map((x) => x.personId) ?? [])).map((p) => [p.id, p] as const));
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
      const label = (personId: string) => households.find((h) => h.members.some((x) => x.personId === personId))?.name ?? 'Someone';
      return {
        day: fmtDay(m.startsAt, tz),
        startsAt: m.startsAt,
        past: m.endsAt < context.now(),
        theme: context.item.title.replace(/^Dinner: /, ''),
        host: host?.name ?? null,
        household: hh ? { id: hh.id, name: hh.name } : null,
        rsvp: my ? { answer: my.answer, adults: my.adults, kids3Up: my.kids3Up, kidsUnder3: my.kidsUnder3, guests: my.guests } : null,
        defaults: hh ? defaultCounts(hh, people, m.startsAt, tz) : { adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 },
        headcount: {
          food: hc.food,
          adults: hc.adults,
          kids3Up: hc.kids3Up,
          kidsUnder3: hc.kidsUnder3,
          guests: hc.guests,
          households: hc.coming,
          noReply: hc.noReply.length,
        },
        guestRsvps: member ? hc.guestRsvps : [],
        items: items.map((i) => ({
          id: i.id,
          label: i.label,
          tags: i.tags,
          standing: !!i.standingKey,
          addedByMe: !!viewer.personId && i.addedBy === viewer.personId,
          claimedBy: i.claimedBy
            ? { label: label(i.claimedBy), mine: mineIds.has(i.claimedBy), guestName: null as string | null }
            : i.guestName
              ? member
                ? { label: i.guestName, mine: false, guestName: i.guestName as string | null }
                : // a guest sees only their own name back; anyone else's claim is just "A guest"
                  same(i.guestName, input.name ?? '') && !viewer.personId
                  ? { label: i.guestName, mine: true, guestName: i.guestName as string | null }
                  : { label: 'A guest', mine: false, guestName: null }
              : null,
        })),
        // allergies only for members: a guest is told to ask their host
        allergies: member ? await allergiesFor(context, hc.comingHouseholds) : null,
      };
    }),

  /** A guest's own RSVP, looked up by the name they typed. */
  mine: api
    .page('dinner')
    .input(PageInput.extend({ name: GuestName }))
    .handler(async ({ context, input }) => {
      const m = await meetingOf(context, { write: false });
      const rows = await context.tx((tx) => tx.select().from(t.guestRsvp).where(eq(t.guestRsvp.meetingId, m.id)));
      const g = rows.find((r) => same(r.name, input.name));
      return g ? { adults: g.adults, kids3Up: g.kids3Up, kidsUnder3: g.kidsUnder3 } : null;
    }),

  rsvp: api
    .page('dinner', { write: true, guest: true })
    .input(PageInput.extend({ answer: z.enum(['yes', 'no']), counts: Counts, name: GuestName.optional() }))
    .handler(async ({ context, input }) => {
      const m = await meetingOf(context, { write: true });
      const { viewer } = context;
      if (viewer.personId) {
        const hh = await myHousehold(context, viewer.personId);
        if (!hh) throw new ORPCError('BAD_REQUEST', { message: 'You are not in a household' });
        await saveRsvp(context, m.id, hh, viewer.personId, { answer: input.answer, ...input.counts });
        return { ok: true as const };
      }
      if (!input.name) throw new ORPCError('BAD_REQUEST', { message: 'Add your name' });
      const name = input.name;
      const c = PersonCounts.parse(input.counts);
      if (input.answer === 'yes' && c.adults + c.kids3Up + c.kidsUnder3 === 0)
        throw new ORPCError('BAD_REQUEST', { message: "Add at least one person, or choose Can't make it" });
      await context.tx(async (tx) => {
        const rows = await tx.select().from(t.guestRsvp).where(eq(t.guestRsvp.meetingId, m.id));
        const have = rows.find((r) => same(r.name, name));
        if (input.answer === 'no') {
          if (have) await tx.delete(t.guestRsvp).where(eq(t.guestRsvp.id, have.id));
          return;
        }
        if (have) await tx.update(t.guestRsvp).set(c).where(eq(t.guestRsvp.id, have.id));
        else await tx.insert(t.guestRsvp).values({ communityId: context.communityId, meetingId: m.id, name, ...c });
      });
      return { ok: true as const };
    }),

  claim: api
    .page('dinner', { write: true, guest: true })
    .input(PageInput.extend({ mealItemId: z.string(), name: GuestName.optional() }))
    .handler(async ({ context, input }) => {
      const m = await meetingOf(context, { write: true });
      const { viewer } = context;
      if (!viewer.personId && !input.name) throw new ORPCError('BAD_REQUEST', { message: 'Add your name' });
      const rows = await context.tx((tx) =>
        tx
          .update(t.item)
          .set(viewer.personId ? { claimedBy: viewer.personId } : { guestName: input.name as string })
          .where(
            and(
              eq(t.item.id, input.mealItemId),
              eq(t.item.meetingId, m.id),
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
    .page('dinner', { write: true, guest: true })
    .input(PageInput.extend({ mealItemId: z.string(), name: GuestName.optional() }))
    .handler(async ({ context, input }) => {
      const m = await meetingOf(context, { write: true });
      const { viewer } = context;
      const [it] = await context.tx((tx) =>
        tx
          .select()
          .from(t.item)
          .where(and(eq(t.item.id, input.mealItemId), eq(t.item.meetingId, m.id))),
      );
      if (!it) return;
      const mine = viewer.personId
        ? !!it.claimedBy && (await memberIds(context, viewer.personId)).has(it.claimedBy)
        : !!input.name && same(it.guestName, input.name);
      if (!mine) throw new ORPCError('FORBIDDEN', { message: 'You can only change your own claim' });
      await context.tx((tx) => tx.update(t.item).set({ claimedBy: null, guestName: null }).where(eq(t.item.id, it.id)));
    }),

  /** Members add something they will bring (guests claim what is listed). */
  add: api
    .page('dinner', { write: true })
    .input(PageInput.extend({ label: z.string().trim().min(1).max(80) }))
    .handler(async ({ context, input }) => {
      const m = await meetingOf(context, { write: true });
      const me = context.viewer.personId as string;
      await context.tx(async (tx) => {
        const n = (await tx.select().from(t.item).where(eq(t.item.meetingId, m.id))).length;
        await tx
          .insert(t.item)
          .values({ communityId: context.communityId, meetingId: m.id, label: input.label, claimedBy: me, addedBy: me, position: 200 + n });
      });
    }),
};
