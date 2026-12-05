import { type MeetingSummary, ref } from '@hct/contracts';
import type { Household, ModuleContext, PageItem } from '@hct/kernel-sdk';
import { ORPCError } from '@hct/kernel-sdk';
import { eq, inArray } from '@hct/kernel-sdk/db';
import { type Counts, type MealsSettings, ageOn } from '../shared/index.ts';
import { hasCommunion, hasMeal, sendTime } from './lib.ts';
import * as t from './schema.ts';

export const settingsOf = (ctx: ModuleContext) => ctx.settings.get<MealsSettings>();
export const tzOf = async (ctx: ModuleContext) => (await ctx.community()).timezone;
export const changed = (ctx: ModuleContext, meetingId: string, reason: string) =>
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
export function defaultCounts(h: Household, people: Map<string, { birthday: string | null }>, on: Date, tz: string): Counts {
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

/** Food count: households that said yes (adults, kids 3 and up, their guests) plus guest RSVPs. Kids under 3 are shown, never counted. */
export async function headcount(ctx: ModuleContext, meetingId: string) {
  const [rows, guestRows] = await Promise.all([
    ctx.tx((tx) => tx.select().from(t.rsvp).where(eq(t.rsvp.meetingId, meetingId))),
    ctx.tx((tx) => tx.select().from(t.guestRsvp).where(eq(t.guestRsvp.meetingId, meetingId))),
  ]);
  const yes = rows.filter((r) => r.answer === 'yes');
  const households = await ctx.directory.listHouseholds();
  const answered = new Set(rows.map((r) => r.householdId));
  const sum = (k: 'adults' | 'kids3Up' | 'kidsUnder3' | 'guests') => yes.reduce((n, r) => n + r[k], 0);
  const sumGuests = (k: 'adults' | 'kids3Up' | 'kidsUnder3') => guestRows.reduce((n, r) => n + r[k], 0);
  const visitors = sumGuests('adults') + sumGuests('kids3Up');
  const adults = sum('adults');
  const kids3Up = sum('kids3Up');
  const guests = sum('guests') + visitors;
  return {
    food: adults + kids3Up + guests,
    adults,
    kids3Up,
    kidsUnder3: sum('kidsUnder3') + sumGuests('kidsUnder3'),
    guests,
    coming: yes.length,
    declined: rows.length - yes.length,
    noReply: households.filter((h) => !answered.has(h.id) && h.members.some((m) => m.role === 'adult')).map((h) => h.name),
    comingHouseholds: yes.map((r) => r.householdId),
    guestRsvps: guestRows.map((g) => ({ id: g.id, name: g.name, adults: g.adults, kids3Up: g.kids3Up, kidsUnder3: g.kidsUnder3 })),
  };
}

export async function allergiesFor(ctx: ModuleContext, householdIds: string[]) {
  if (!householdIds.length) return { groups: [], notes: [] };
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

export const myHousehold = (ctx: ModuleContext, personId: string) => ctx.directory.householdOfPerson(personId);

export async function saveRsvp(
  ctx: ModuleContext,
  meetingId: string,
  hh: Household,
  personId: string,
  input: Counts & { answer: 'yes' | 'no' },
) {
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

export const dinnerKey = (meetingId: string) => `dinner:${meetingId}`;

export async function themeNameOf(ctx: ModuleContext, meetingId: string): Promise<string | null> {
  const [plan] = await ctx.tx((tx) => tx.select().from(t.plan).where(eq(t.plan.meetingId, meetingId)));
  if (!plan?.themeId) return null;
  const [th] = await ctx.tx((tx) =>
    tx
      .select()
      .from(t.theme)
      .where(eq(t.theme.id, plan.themeId as string)),
  );
  return th?.name ?? null;
}

/**
 * Publish (or take down) the Dinner button for one meeting: it is on the page from the RSVP email time until the meeting ends, only for a
 * meeting with a meal that is not cancelled. Idempotent; call it from the sweep and whenever the theme changes. Returns the page item.
 */
export async function syncDinner(ctx: ModuleContext, m: MeetingSummary): Promise<PageItem | null> {
  const s = await settingsOf(ctx);
  const tz = await tzOf(ctx);
  const now = ctx.now();
  const live = hasMeal(s, m.kind) && m.status !== 'cancelled' && m.endsAt > now && now >= sendTime(m.startsAt, s.rsvpDay, s.rsvpHour, tz);
  if (!live) {
    await ctx.page.unpublish(dinnerKey(m.id));
    return null;
  }
  const theme = await themeNameOf(ctx, m.id);
  await ctx.page.publish({
    key: dinnerKey(m.id),
    kind: 'dinner',
    ref: ref('meals.meeting', m.id),
    title: `Dinner: ${theme ?? 'Theme not chosen yet'}`,
    section: 'week',
    meetingId: m.id,
  });
  return (await ctx.page.list()).find((i) => i.key === dinnerKey(m.id)) ?? null;
}

/** The Dinner item of a meeting, if it is on the page now. */
export async function dinnerItem(ctx: ModuleContext, meetingId: string): Promise<PageItem | null> {
  return (await ctx.page.list()).find((i) => i.key === dinnerKey(meetingId)) ?? null;
}
