import { api, ORPCError, PageInput } from '@hct/kernel-sdk';
import type { ModuleContext } from '@hct/kernel-sdk';
import { and, eq, inArray } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { CHILD_MAX_AGE, Range, TypeInput, ageOn, constraintParams } from '../shared/index.ts';
import { type AssignmentRow, type Loaded, assigneeIdOf, currentRows, ensureTypes, getType, load, personName, planOf } from './data.ts';
import { evaluate, solve } from './engine/solver.ts';
import { type PubCell, meetingEditProblem, planPublish, whoToEmail } from './publish.ts';
import { DAY } from './engine/types.ts';
import { scheduleView, syncSchedulePage, youLine } from './page.ts';
import { appUrl, coordinatorsOf, fmtDay, myHouseholdIds, peopleFor, publishedFor } from './lib.ts';
import * as t from './schema.ts';

const MANAGE = 'scheduling.schedule.manage';
const scope = (i: { scheduleKey: string }) => i.scheduleKey;
const manage = () => api.can(MANAGE, { scope });
const RangeIn = Range;
const defaultRange = (ctx: ModuleContext) => {
  const from = new Date(ctx.now().getTime() - DAY);
  return { from, to: new Date(from.getTime() + 13 * 7 * DAY) };
};
const tzOf = async (ctx: ModuleContext) => (await ctx.community()).timezone;
const changed = (ctx: ModuleContext, meetingIds: string[], reason: string) =>
  ctx.tx((tx) => ctx.events.publish(tx, 'meeting.changed', { meetingIds, reason }));

async function requireEditor(ctx: ModuleContext) {
  if (!((await ctx.canAny(MANAGE)) || (await ctx.can('scheduling.type.admin'))))
    throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
}

/* ------------------------- board ------------------------- */

async function boardData(ctx: ModuleContext, scheduleKey: string, from: Date, to: Date) {
  const type = await getType(ctx, scheduleKey);
  const l = await load(ctx, type, from, to);
  const plan = planOf(l);
  const violations = evaluate(l.problem, type.constraints, plan);
  const nameOf = (id: string | null) => (id ? (l.assignees.get(id)?.name ?? '(not on roster)') : null);
  const published = new Map<string, AssignmentRow>();
  for (const r of l.rows) if (r.state === 'published') published.set(`${r.meetingId}|${r.slot}`, r);
  const rangeIds = l.meetings.map((m) => m.id);
  const reqs = await ctx.tx((tx) => tx.select().from(t.availabilityRequest).where(eq(t.availabilityRequest.scheduleTypeId, type.id)));
  const req = reqs.sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())[0] ?? null;
  const replies = req ? await ctx.tx((tx) => tx.select().from(t.availabilityReply).where(eq(t.availabilityReply.requestId, req.id))) : [];
  const repliedPeople = new Set(replies.map((r) => r.personId));

  let draftCount = 0;
  const changes = new Set<string>();
  const meetings = l.meetings.map((m) => {
    type Cell = {
      slot: number;
      state: string;
      assigneeId: string | null;
      name: string | null;
      note: string | null;
      locked: boolean;
      changed: boolean;
      warnings: { rule: string; message: string; hard: boolean }[];
    };
    const cells: Cell[] = [];
    for (let slot = 1; slot <= type.slots; slot++) {
      const cur = l.current.get(`${m.id}|${slot}`);
      const pub = published.get(`${m.id}|${slot}`);
      const id = cur ? assigneeIdOf(cur) : null;
      const state = !m.need.needed ? 'skipped' : !cur || !id ? 'open' : cur.locked ? 'locked' : cur.state;
      const isChange = cur?.state === 'draft' && assigneeIdOf(cur) !== (pub ? assigneeIdOf(pub) : null);
      if (cur?.state === 'draft' && (isChange || cur.note !== (pub?.note ?? null) || cur.locked)) draftCount++;
      if (isChange) {
        if (id) changes.add(nameOf(id) as string);
        const old = pub ? assigneeIdOf(pub) : null;
        if (old) changes.add(nameOf(old) as string);
      }
      cells.push({
        slot,
        state,
        assigneeId: id,
        name: nameOf(id),
        note: cur?.note ?? null,
        locked: !!cur?.locked,
        changed: !!isChange,
        warnings: violations
          .filter(
            (v) =>
              v.meetingId === m.id &&
              (v.assigneeIds.includes(id ?? '-') || (v.assigneeIds.length > 1 && v.assigneeIds.includes(id ?? '-'))),
          )
          .map((v) => ({ rule: v.rule, message: v.message, hard: v.hard })),
      });
    }
    const wide = violations.filter(
      (v) => v.meetingId === m.id && !cells.some((c) => c.warnings.some((w) => w.rule === v.rule && w.message === v.message)),
    );
    return {
      id: m.id,
      startsAt: m.startsAt,
      status: m.status,
      kind: m.kind,
      title: m.title,
      location: m.location,
      note: m.note,
      skipped: m.need.needed ? null : m.need.reason,
      kidsInCare: l.kidsInCare.get(m.id) ?? [],
      cells,
      warnings: wide.map((v) => ({ rule: v.rule, message: v.message, hard: v.hard })),
    };
  });
  const load_ = new Map<string, number>();
  for (const ids of plan.slots.values()) for (const id of ids) load_.set(id, (load_.get(id) ?? 0) + 1);
  const roster = [...l.assignees.values()]
    .map((a) => ({
      id: a.id,
      name: a.name,
      load: (l.problem.history.get(a.id) ?? 0) + (load_.get(a.id) ?? 0),
      planned: load_.get(a.id) ?? 0,
      away: rangeIds.filter((m) => l.problem.unavailable.has(`${m}|${a.id}`)).length,
      replied: req ? a.personIds.some((p) => repliedPeople.has(p)) : null,
      isParent: [...l.problem.parents.values()].some((s) => s.has(a.id)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const needed = l.problem.meetings.length;
  const parentCount = roster.filter((r) => r.isParent).length;
  const forecast = {
    rosterSize: roster.length,
    nights: needed,
    slots: type.slots,
    everyWeeks: roster.length ? Math.round((roster.length / type.slots) * (13 / Math.max(needed, 1)) * 10) / 10 : null,
    parents: parentCount,
    parentEveryWeeks: parentCount && needed ? Math.round((parentCount / Math.max(1, needed)) * 13 * 10) / 10 : null,
    othersEveryWeeks:
      roster.length - parentCount > 0 && needed
        ? Math.round(((roster.length - parentCount) / Math.max(1, needed * type.slots - needed)) * 13 * 10) / 10
        : null,
  };
  return {
    type: { ...type },
    from,
    to,
    meetings,
    roster,
    forecast,
    request: req ? { id: req.id, replyBy: req.replyBy, sentAt: req.sentAt, replied: replies.length, total: roster.length } : null,
    summary: {
      drafts: draftCount,
      changes: [...changes],
      hardWarnings: violations.filter((v) => v.hard).length,
      warnings: violations.length,
    },
    _l: l,
  };
}

const slotRows = (rows: AssignmentRow[], meetingId: string, slot: number) =>
  rows.filter((r) => r.meetingId === meetingId && r.slot === slot);

export const router = {
  /* ---- everyone ---- */
  types: api.can('scheduling.access').handler(async ({ context }) => {
    const types = await ensureTypes(context);
    return Promise.all(
      types.map(async (x) => ({
        key: x.key,
        name: x.name,
        hue: x.hue,
        assigneeKind: x.assigneeKind,
        hasTopic: x.hasTopic,
        canManage: await context.can(MANAGE, x.key),
        fragmentKey: x.fragmentKey,
      })),
    );
  }),

  meetings: {
    list: api
      .can('scheduling.access')
      .input(z.object({ from: z.date().optional(), to: z.date().optional() }).default({}))
      .handler(async ({ context, input }) => {
        const types = await ensureTypes(context);
        const from = input.from ?? new Date(context.now().getTime() - 7 * DAY);
        const to = input.to ?? new Date(from.getTime() + 27 * 7 * DAY);
        const meetings = await context.meetings.list({ from, to, includeCancelled: true });
        const ids = meetings.map((m) => m.id);
        const fragments = ids.length ? await context.capabilities.callAll('meeting.fragments', { meetingIds: ids }) : [];
        const mine = await myCells(context, ids, types);
        const canEdit = (await context.canAny(MANAGE)) || (await context.can('scheduling.type.admin'));
        const managed = new Set<string>();
        for (const x of types) if (await context.can(MANAGE, x.key)) managed.add(x.fragmentKey);
        const columns = new Map<string, { key: string; label: string; order: number }>();
        for (const f of fragments) if (!columns.has(f.key)) columns.set(f.key, { key: f.key, label: f.label, order: f.order });
        for (const x of types)
          if (!columns.has(x.fragmentKey))
            columns.set(x.fragmentKey, { key: x.fragmentKey, label: x.fragmentLabel, order: x.fragmentOrder });
        return {
          canEdit,
          columns: [...columns.values()].sort((a, b) => a.order - b.order),
          editable: [...managed],
          scheduleKeys: Object.fromEntries(types.map((x) => [x.fragmentKey, x.key])),
          rows: meetings.map((m) => ({ meeting: m, fragments: fragments.filter((f) => f.meetingId === m.id), mine: mine.get(m.id) ?? [] })),
        };
      }),
  },

  assignments: {
    mine: api.can('scheduling.access').handler(async ({ context }) => {
      const types = await ensureTypes(context);
      const tz = await tzOf(context);
      const meetings = await context.meetings.list({ from: new Date(context.now().getTime() - 6 * 3_600_000), includeCancelled: false });
      const hhs = new Set(await myHouseholdIds(context, context.user.personId));
      const rows = (
        await publishedFor(
          context,
          meetings.map((m) => m.id),
        )
      ).filter((r) => r.personId === context.user.personId || (r.householdId && hhs.has(r.householdId)));
      const byId = new Map(meetings.map((m) => [m.id, m] as const));
      return rows
        .map((r) => ({ r, m: byId.get(r.meetingId), type: types.find((x) => x.id === r.scheduleTypeId) }))
        .filter((x) => x.m && x.type)
        .sort((a, b) => (a.m?.startsAt.getTime() ?? 0) - (b.m?.startsAt.getTime() ?? 0))
        .map(({ r, m, type }) => ({
          id: r.id,
          schedule: type?.name ?? '',
          hue: type?.hue ?? 'slate',
          meetingId: r.meetingId,
          startsAt: m?.startsAt as Date,
          day: fmtDay(m?.startsAt as Date, tz),
          title: m?.title ?? null,
          location: m?.location ?? null,
          note: r.note,
          forHousehold: !!r.householdId,
        }));
    }),
    cantMakeIt: api
      .can('scheduling.access')
      .input(z.object({ assignmentId: z.string() }))
      .handler(async ({ context, input }) => releaseSlot(context, input.assignmentId, context.user.personId)),
  },

  /* ---- house church page bubble: Schedule & Childcare ---- */
  page: {
    /** The next meetings and who does what. The viewer's own slots are marked. */
    get: api
      .page('schedule')
      .input(PageInput)
      .handler(async ({ context }) => {
        const { member, personId } = context.viewer;
        return { member, canRelease: member && !!personId, meetings: await scheduleView(context, member ? personId : null) };
      }),
    /** The button's second line: "You: Teaching on Dec 18" (null when the viewer has no turn). */
    status: api
      .page('schedule')
      .input(PageInput)
      .handler(async ({ context }) => {
        const { member, personId } = context.viewer;
        return { line: member && personId ? youLine(await scheduleView(context, personId)) : null };
      }),
    /** Members only: the existing "Can't make it" flow (frees the slot and tells the coordinators). */
    cantMakeIt: api
      .page('schedule', { write: true })
      .input(PageInput.extend({ assignmentId: z.string() }))
      .handler(async ({ context, input }) => {
        const { member, personId } = context.viewer;
        if (!member || !personId) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to do this' });
        return releaseSlot(context, input.assignmentId, personId);
      }),
  },

  /* ---- signed links ---- */
  link: {
    cantMakeItInfo: api.link('cant_make_it').handler(async ({ context }) => {
      const a = await context.tx((tx) =>
        tx
          .select()
          .from(t.assignment)
          .where(eq(t.assignment.id, context.link.item ?? ''))
          .then((r) => r[0] ?? null),
      );
      if (!a) return { found: false as const };
      const m = await context.meetings.get(a.meetingId);
      const type = (await ensureTypes(context)).find((x) => x.id === a.scheduleTypeId);
      const tz = await tzOf(context);
      return {
        found: true as const,
        schedule: type?.name ?? '',
        day: m ? fmtDay(m.startsAt, tz) : '',
        past: !!m && m.startsAt < context.now(),
      };
    }),
    cantMakeIt: api
      .link('cant_make_it')
      .handler(async ({ context }) => releaseSlot(context, context.link.item ?? '', context.link.personId)),
    availabilityInfo: api
      .link('availability')
      .handler(async ({ context }) =>
        availabilityInfo(
          context,
          context.link.item ?? '',
          context.link.personId,
          (context.link.data?.meetingId as string | undefined) ?? null,
        ),
      ),
    availabilitySubmit: api
      .link('availability')
      .input(z.object({ unavailableMeetingIds: z.array(z.string()) }))
      .handler(async ({ context, input }) => {
        const info = await availabilityInfo(context, context.link.item ?? '', context.link.personId, null);
        if (!info.ok) throw new ORPCError('BAD_REQUEST', { message: 'This request is not open to you' });
        await setUnavailable(
          context,
          info.assigneeKind,
          info.assigneeId,
          info.meetings.map((m) => m.id),
          input.unavailableMeetingIds,
          'email',
        );
        await context.tx((tx) =>
          tx
            .insert(t.availabilityReply)
            .values({ communityId: context.communityId, requestId: context.link.item as string, personId: context.link.personId })
            .onConflictDoNothing(),
        );
        return { ok: true as const };
      }),
  },

  availability: {
    mine: api.can('scheduling.access').handler(async ({ context }) => {
      const types = await ensureTypes(context);
      const me = context.user.personId;
      const hhIds = await myHouseholdIds(context, me);
      const tz = await tzOf(context);
      const meetings = await context.meetings.list({ from: context.now(), to: new Date(context.now().getTime() + 26 * 7 * DAY) });
      const ids = meetings.map((m) => m.id);
      const rows = ids.length ? await context.tx((tx) => tx.select().from(t.unavailable).where(inArray(t.unavailable.meetingId, ids))) : [];
      const roster = await context.tx((tx) => tx.select().from(t.rosterEntry));
      const hostingTypes = types.filter(
        (x) =>
          x.assigneeKind === 'household' && roster.some((r) => r.scheduleTypeId === x.id && r.householdId && hhIds.includes(r.householdId)),
      );
      const onRoster = types.filter((x) =>
        roster.some((r) => r.scheduleTypeId === x.id && (r.personId === me || (r.householdId && hhIds.includes(r.householdId)))),
      );
      const requests = await context.tx((tx) => tx.select().from(t.availabilityRequest));
      const replies = await context.tx((tx) => tx.select().from(t.availabilityReply).where(eq(t.availabilityReply.personId, me)));
      const open = requests
        .filter(
          (r) =>
            onRoster.some((x) => x.id === r.scheduleTypeId) &&
            (!r.replyBy || r.replyBy >= context.now()) &&
            !replies.some((p) => p.requestId === r.id),
        )
        .map((r) => ({
          id: r.id,
          schedule: types.find((x) => x.id === r.scheduleTypeId)?.name ?? '',
          replyBy: r.replyBy,
          url: context.links.create({ action: 'availability', personId: me, item: r.id }).url,
        }));
      return {
        household:
          hostingTypes.length > 0 ? { label: hostingTypes.map((x) => x.name.toLowerCase()).join(' or '), id: hhIds[0] as string } : null,
        open,
        meetings: meetings.map((m) => ({
          id: m.id,
          startsAt: m.startsAt,
          day: fmtDay(m.startsAt, tz),
          title: m.title,
          kind: m.kind,
          away: rows.some((r) => r.meetingId === m.id && r.personId === me),
          householdAway: rows.some((r) => r.meetingId === m.id && r.householdId && hhIds.includes(r.householdId)),
        })),
      };
    }),
    setAway: api
      .can('scheduling.access')
      .input(z.object({ meetingId: z.string(), away: z.boolean() }))
      .handler(async ({ context, input }) => {
        const me = context.user.personId;
        await context.tx(async (tx) => {
          if (input.away)
            await tx
              .insert(t.unavailable)
              .values({ communityId: context.communityId, meetingId: input.meetingId, personId: me })
              .onConflictDoNothing();
          else await tx.delete(t.unavailable).where(and(eq(t.unavailable.meetingId, input.meetingId), eq(t.unavailable.personId, me)));
        });
      }),
    setHouseholdAway: api
      .can('scheduling.access')
      .input(z.object({ meetingId: z.string(), away: z.boolean() }))
      .handler(async ({ context, input }) => {
        const [hh] = await myHouseholdIds(context, context.user.personId);
        if (!hh) throw new ORPCError('BAD_REQUEST', { message: 'You are not in a household' });
        await context.tx(async (tx) => {
          if (input.away)
            await tx
              .insert(t.unavailable)
              .values({ communityId: context.communityId, meetingId: input.meetingId, householdId: hh })
              .onConflictDoNothing();
          else await tx.delete(t.unavailable).where(and(eq(t.unavailable.meetingId, input.meetingId), eq(t.unavailable.householdId, hh)));
        });
      }),
    ask: manage()
      .input(RangeIn.extend({ replyBy: z.date().nullable() }))
      .handler(async ({ context, input }) => {
        const type = await getType(context, input.scheduleKey);
        const l = await load(context, type, input.from, input.to);
        const needed = l.meetings.filter((m) => m.need.needed);
        if (!needed.length) throw new ORPCError('BAD_REQUEST', { message: 'No meetings in that range need this schedule' });
        const tz = await tzOf(context);
        const [req] = await context.tx((tx) =>
          tx
            .insert(t.availabilityRequest)
            .values({
              communityId: context.communityId,
              scheduleTypeId: type.id,
              fromMeeting: needed[0]?.id as string,
              toMeeting: needed[needed.length - 1]?.id as string,
              fromDate: input.from,
              toDate: input.to,
              replyBy: input.replyBy,
            })
            .returning(),
        );
        let sent = 0;
        const done = new Set<string>();
        for (const a of l.assignees.values())
          for (const p of await peopleFor(context, type, a.id, l.households)) {
            if (done.has(p.id)) continue;
            done.add(p.id);
            const dates = needed.map((m) => ({
              label: fmtDay(m.startsAt, tz),
              url: context.links.create({ action: 'availability', personId: p.id, item: req?.id as string, data: { meetingId: m.id } }).url,
            }));
            await context.notify.send(
              'scheduling.availability_request',
              { personId: p.id },
              {
                schedule: type.name,
                replyBy: input.replyBy ? fmtDay(input.replyBy, tz) : null,
                dates,
                url: context.links.create({ action: 'availability', personId: p.id, item: req?.id as string }).url,
              },
            );
            sent++;
          }
        return { sent, requestId: req?.id as string };
      }),
  },

  childCare: {
    list: api
      .can('scheduling.access')
      .input(z.object({ all: z.boolean().default(false) }).default({ all: false }))
      .handler(async ({ context, input }) => {
        if (input.all) await context.assertCan(MANAGE, 'childcare');
        const tz = (await context.community()).timezone;
        const designated = new Set(
          (await context.tx((tx) => tx.select().from(t.childCare).where(eq(t.childCare.communityId, context.communityId)))).map(
            (c) => c.personId,
          ),
        );
        const mine = await myHouseholdIds(context, context.user.personId);
        const out = [];
        for (const h of await context.directory.listHouseholds()) {
          if (!input.all && !mine.includes(h.id)) continue;
          const kids = await context.directory.getPeople(h.members.filter((m) => m.role === 'child').map((m) => m.personId));
          for (const k of kids)
            if (k.birthday && ageOn(k.birthday, context.now(), tz) <= CHILD_MAX_AGE)
              out.push({
                personId: k.id,
                name: personName(context, k),
                household: h.name,
                age: ageOn(k.birthday, context.now(), tz),
                inCare: designated.has(k.id),
              });
        }
        return out;
      }),
    set: api
      .can('scheduling.access')
      .input(z.object({ personId: z.string(), on: z.boolean() }))
      .handler(async ({ context, input }) => {
        const hh = await context.directory.householdOfPerson(input.personId);
        const isParent = !!hh && hh.members.some((m) => m.personId === context.user.personId && m.role === 'adult');
        if (!isParent && !(await context.can(MANAGE, 'childcare'))) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
        if (!(await context.directory.getPerson(input.personId))) throw new ORPCError('NOT_FOUND', { message: 'Person not found' });
        await context.tx(async (tx) => {
          if (input.on)
            await tx.insert(t.childCare).values({ personId: input.personId, communityId: context.communityId }).onConflictDoNothing();
          else
            await tx
              .delete(t.childCare)
              .where(and(eq(t.childCare.communityId, context.communityId), eq(t.childCare.personId, input.personId)));
        });
      }),
  },

  /* ---- coordinators ---- */
  board: manage()
    .input(z.object({ scheduleKey: z.string(), from: z.date().optional(), to: z.date().optional() }))
    .handler(async ({ context, input }) => {
      const r = { ...defaultRange(context), ...(input.from ? { from: input.from } : {}), ...(input.to ? { to: input.to } : {}) };
      const { _l, ...rest } = await boardData(context, input.scheduleKey, r.from, r.to);
      void _l;
      return rest;
    }),

  fill: manage()
    .input(RangeIn)
    .handler(async ({ context, input }) => {
      const type = await getType(context, input.scheduleKey);
      const l = await load(context, type, input.from, input.to);
      const res = await solve(l.problem, type.constraints);
      const tz = await tzOf(context);
      await context.tx(async (tx) => {
        const ids = l.meetings.map((m) => m.id);
        const drafts = l.rows.filter((r) => r.state === 'draft' && !r.locked && ids.includes(r.meetingId));
        if (drafts.length)
          await tx.delete(t.assignment).where(
            inArray(
              t.assignment.id,
              drafts.map((d) => d.id),
            ),
          );
        for (const [meetingId, chosen] of res.chosen) {
          const fixedSlots = new Set<number>();
          for (let s = 1; s <= type.slots; s++) {
            const cur = l.current.get(`${meetingId}|${s}`);
            if (cur && assigneeIdOf(cur) && (cur.locked || cur.state === 'published')) fixedSlots.add(s);
          }
          const free = Array.from({ length: type.slots }, (_, i) => i + 1).filter((s) => !fixedSlots.has(s));
          for (const [i, id] of chosen.entries()) {
            const slot = free[i];
            if (!slot) continue;
            const pub = l.rows.find((r) => r.meetingId === meetingId && r.slot === slot && r.state === 'published');
            if (pub && assigneeIdOf(pub) === id) continue;
            await tx
              .delete(t.assignment)
              .where(
                and(
                  eq(t.assignment.meetingId, meetingId),
                  eq(t.assignment.scheduleTypeId, type.id),
                  eq(t.assignment.slot, slot),
                  eq(t.assignment.state, 'draft'),
                ),
              );
            await tx.insert(t.assignment).values({
              communityId: context.communityId,
              meetingId,
              scheduleTypeId: type.id,
              slot,
              state: 'draft',
              ...(type.assigneeKind === 'person' ? { personId: id } : { householdId: id }),
            });
          }
        }
      });
      const date = new Map(l.meetings.map((m) => [m.id, m.startsAt] as const));
      return {
        status: res.status,
        filled: [...res.chosen.values()].reduce((n, v) => n + v.length, 0),
        blocked: res.blocked.map((b) => ({
          meetingId: b.meetingId,
          day: fmtDay(date.get(b.meetingId) as Date, tz),
          rules: b.rules,
          message: b.message,
        })),
      };
    }),

  discard: manage()
    .input(RangeIn)
    .handler(async ({ context, input }) => {
      const type = await getType(context, input.scheduleKey);
      const meetings = await context.meetings.list({ from: input.from, to: input.to, includeCancelled: true });
      const ids = meetings.map((m) => m.id);
      if (ids.length)
        await context.tx((tx) =>
          tx
            .delete(t.assignment)
            .where(and(eq(t.assignment.scheduleTypeId, type.id), eq(t.assignment.state, 'draft'), inArray(t.assignment.meetingId, ids))),
        );
    }),

  setCell: manage()
    .input(
      z.object({
        scheduleKey: z.string(),
        meetingId: z.string(),
        slot: z.number().int().min(1),
        assigneeId: z.string().nullable(),
        note: z.string().nullable().optional(),
        locked: z.boolean().optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const type = await getType(context, input.scheduleKey);
      await context.tx(async (tx) => {
        const rows = slotRows(
          await tx
            .select()
            .from(t.assignment)
            .where(and(eq(t.assignment.scheduleTypeId, type.id), eq(t.assignment.meetingId, input.meetingId))),
          input.meetingId,
          input.slot,
        );
        const pub = rows.find((r) => r.state === 'published');
        const draft = rows.find((r) => r.state === 'draft');
        const cur = draft ?? pub;
        if (draft) await tx.delete(t.assignment).where(eq(t.assignment.id, draft.id));
        const note = input.note === undefined ? (cur?.note ?? null) : input.note || null;
        const locked = input.locked ?? cur?.locked ?? false;
        if (input.assigneeId === null) {
          if (pub)
            await tx.insert(t.assignment).values({
              communityId: context.communityId,
              meetingId: input.meetingId,
              scheduleTypeId: type.id,
              slot: input.slot,
              state: 'draft',
            });
          return;
        }
        const same = pub && assigneeIdOf(pub) === input.assigneeId && pub.note === note && pub.locked === locked;
        if (same) return;
        await tx.insert(t.assignment).values({
          communityId: context.communityId,
          meetingId: input.meetingId,
          scheduleTypeId: type.id,
          slot: input.slot,
          state: 'draft',
          note,
          locked,
          ...(type.assigneeKind === 'person' ? { personId: input.assigneeId } : { householdId: input.assigneeId }),
        });
      });
    }),

  candidates: manage()
    .input(RangeIn.extend({ meetingId: z.string(), slot: z.number().int().min(1) }))
    .handler(async ({ context, input }) => {
      const type = await getType(context, input.scheduleKey);
      const l = await load(context, type, input.from, input.to);
      const base = planOf(l);
      const cur = l.current.get(`${input.meetingId}|${input.slot}`);
      const curId = cur ? assigneeIdOf(cur) : null;
      const baseline = evaluate(l.problem, type.constraints, base).filter((v) => v.meetingId === input.meetingId);
      const loads = new Map<string, number>();
      for (const ids of base.slots.values()) for (const id of ids) loads.set(id, (loads.get(id) ?? 0) + 1);
      const total = [...l.assignees.keys()].reduce((n, id) => n + (l.problem.history.get(id) ?? 0) + (loads.get(id) ?? 0), 0);
      const target = l.assignees.size ? total / l.assignees.size : 0;
      const out = [...l.assignees.values()].map((a) => {
        const ids = (base.slots.get(input.meetingId) ?? []).filter((id) => id !== curId);
        const plan = { slots: new Map(base.slots) };
        plan.slots.set(input.meetingId, [...ids, a.id]);
        const v = evaluate(l.problem, type.constraints, plan).filter(
          (x) => x.meetingId === input.meetingId && (x.assigneeIds.includes(a.id) || !baseline.some((b) => b.rule === x.rule)),
        );
        const load = (l.problem.history.get(a.id) ?? 0) + (loads.get(a.id) ?? 0) - (a.id === curId ? 1 : 0);
        return {
          assigneeId: a.id,
          name: a.name,
          available: !l.problem.unavailable.has(`${input.meetingId}|${a.id}`),
          load,
          target: Math.round(target * 10) / 10,
          warnings: v.map((x) => ({ rule: x.rule, hard: x.hard })),
          current: a.id === curId,
        };
      });
      return out.sort(
        (a, b) =>
          Number(a.warnings.some((w) => w.hard)) - Number(b.warnings.some((w) => w.hard)) ||
          Number(b.available) - Number(a.available) ||
          a.load - a.target - (b.load - b.target) ||
          a.name.localeCompare(b.name),
      );
    }),

  publish: manage()
    .input(RangeIn.extend({ confirm: z.boolean().default(false) }))
    .handler(async ({ context, input }) => {
      const type = await getType(context, input.scheduleKey);
      const l = await load(context, type, input.from, input.to);
      const hard = evaluate(l.problem, type.constraints, planOf(l)).filter((v) => v.hard);
      if (hard.length && !input.confirm) return { published: false as const, hardWarnings: hard.length };
      const ids = new Set(l.meetings.map((m) => m.id));
      const drafts = l.rows.filter((r) => r.state === 'draft' && ids.has(r.meetingId));
      const cell = (r: AssignmentRow): PubCell => ({
        id: r.id,
        meetingId: r.meetingId,
        slot: r.slot,
        assigneeId: assigneeIdOf(r),
        note: r.note,
        locked: r.locked,
      });
      const plan = planPublish(l.rows.filter((r) => r.state === 'published' && ids.has(r.meetingId)).map(cell), drafts.map(cell));
      const tz = await tzOf(context);
      const now = context.now();
      const inserted: { meetingId: string; slot: number; assigneeId: string; id: string }[] = [];
      await context.tx(async (tx) => {
        if (plan.draftIds.length) await tx.delete(t.assignment).where(inArray(t.assignment.id, plan.draftIds));
        if (plan.deletes.length)
          await tx.delete(t.assignment).where(
            inArray(
              t.assignment.id,
              plan.deletes.map((d) => d.id),
            ),
          );
        for (const u of plan.updates)
          await tx.update(t.assignment).set({ note: u.note, locked: u.locked }).where(eq(t.assignment.id, u.id));
        for (const i of plan.inserts) {
          const [row] = await tx
            .insert(t.assignment)
            .values({
              communityId: context.communityId,
              meetingId: i.meetingId,
              scheduleTypeId: type.id,
              slot: i.slot,
              note: i.note,
              locked: i.locked,
              state: 'published',
              publishedAt: now,
              ...(type.assigneeKind === 'person' ? { personId: i.assigneeId } : { householdId: i.assigneeId }),
            })
            .returning();
          inserted.push({ meetingId: i.meetingId, slot: i.slot, assigneeId: i.assigneeId, id: row?.id as string });
        }
        await context.events.publish(tx, 'meeting.changed', {
          meetingIds: [...new Set(drafts.map((d) => d.meetingId))],
          reason: `${type.name} published`,
        });
      });
      const meetingById = new Map(l.meetings.map((m) => [m.id, m] as const));
      if (type.setsLocation) {
        const addressOf = (id: string) => l.households.find((x) => x.id === id)?.address ?? null;
        for (const i of inserted) {
          const addr = addressOf(i.assigneeId);
          if (addr) await context.meetings.update(i.meetingId, { location: addr });
        }
        for (const d of plan.deletes) {
          const m = meetingById.get(d.meetingId);
          const old = d.assigneeId ? addressOf(d.assigneeId) : null;
          if (m && old && m.location === old && !inserted.some((i) => i.meetingId === d.meetingId))
            await context.meetings.update(d.meetingId, { location: null });
        }
      }
      const mail = whoToEmail(plan);
      type Entry = { label: string; detail: string | null; cantUrl: string; at: Date };
      const dates = new Map<string, Entry[]>();
      const removed = new Map<string, { label: string; at: Date }[]>();
      for (const i of inserted)
        for (const person of await peopleFor(context, type, i.assigneeId, l.households)) {
          const m = meetingById.get(i.meetingId);
          if (!m) continue;
          dates.set(person.id, [
            ...(dates.get(person.id) ?? []),
            {
              label: fmtDay(m.startsAt, tz),
              detail: m.title ?? m.location ?? null,
              cantUrl: context.links.create({ action: 'cant_make_it', personId: person.id, item: i.id }).url,
              at: m.startsAt,
            },
          ]);
        }
      for (const r of mail.removed)
        for (const person of await peopleFor(context, type, r.assigneeId, l.households)) {
          const m = meetingById.get(r.meetingId);
          if (m) removed.set(person.id, [...(removed.get(person.id) ?? []), { label: fmtDay(m.startsAt, tz), at: m.startsAt }]);
        }
      const people = new Set([...dates.keys(), ...removed.keys()]);
      const byTime = <T extends { at: Date }>(a: T[] = []) => [...a].sort((x, y) => x.at.getTime() - y.at.getTime());
      for (const personId of people)
        await context.notify.send(
          'scheduling.assignments',
          { personId },
          {
            schedule: type.name,
            dates: byTime(dates.get(personId)).map(({ at: _a, ...d }) => d),
            removed: byTime(removed.get(personId)).map((r) => r.label),
            url: `${appUrl()}/scheduling/assignments`,
          },
        );
      await syncSchedulePage(context);
      return { published: true as const, count: inserted.length + plan.updates.length, emailed: people.size };
    }),

  setTopics: manage()
    .input(z.object({ scheduleKey: z.string(), topics: z.array(z.object({ meetingId: z.string(), title: z.string().max(200) })) }))
    .handler(async ({ context, input }) => {
      const type = await getType(context, input.scheduleKey);
      if (!type.hasTopic) throw new ORPCError('BAD_REQUEST', { message: 'This schedule has no topic' });
      for (const x of input.topics) await context.meetings.update(x.meetingId, { title: x.title.trim() || null });
      await changed(
        context,
        input.topics.map((x) => x.meetingId),
        'Topic changed',
      );
    }),

  roster: {
    options: manage()
      .input(z.object({ scheduleKey: z.string(), q: z.string().default('') }))
      .handler(async ({ context, input }) => {
        const type = await getType(context, input.scheduleKey);
        const on = await context.tx((tx) => tx.select().from(t.rosterEntry).where(eq(t.rosterEntry.scheduleTypeId, type.id)));
        const taken = new Set(on.map((r) => r.personId ?? r.householdId));
        const q = input.q.trim().toLowerCase();
        if (type.assigneeKind === 'person')
          return (await (q ? context.directory.searchPeople(q, 20) : context.directory.listPeople({ limit: 100 })))
            .filter((p) => !taken.has(p.id))
            .map((p) => ({ id: p.id, name: personName(context, p) }));
        return (await context.directory.listHouseholds())
          .filter((h) => !taken.has(h.id) && h.name.toLowerCase().includes(q))
          .map((h) => ({ id: h.id, name: h.name }));
      }),
    add: manage()
      .input(z.object({ scheduleKey: z.string(), assigneeId: z.string() }))
      .handler(async ({ context, input }) => {
        const type = await getType(context, input.scheduleKey);
        await context.tx((tx) =>
          tx
            .insert(t.rosterEntry)
            .values({
              communityId: context.communityId,
              scheduleTypeId: type.id,
              ...(type.assigneeKind === 'person' ? { personId: input.assigneeId } : { householdId: input.assigneeId }),
            })
            .onConflictDoNothing(),
        );
      }),
    remove: manage()
      .input(z.object({ scheduleKey: z.string(), assigneeId: z.string() }))
      .handler(async ({ context, input }) => {
        const type = await getType(context, input.scheduleKey);
        await context.tx((tx) =>
          tx
            .delete(t.rosterEntry)
            .where(
              and(
                eq(t.rosterEntry.scheduleTypeId, type.id),
                type.assigneeKind === 'person'
                  ? eq(t.rosterEntry.personId, input.assigneeId)
                  : eq(t.rosterEntry.householdId, input.assigneeId),
              ),
            ),
        );
      }),
  },

  /* ---- meeting editor ---- */
  meeting: {
    get: api
      .can('scheduling.access')
      .input(z.object({ meetingId: z.string() }))
      .handler(async ({ context, input }) => {
        await requireEditor(context);
        const m = await context.meetings.get(input.meetingId);
        if (!m) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
        const types = await ensureTypes(context);
        const over = await context.tx((tx) => tx.select().from(t.meetingNeed).where(eq(t.meetingNeed.meetingId, input.meetingId)));
        const admin = await context.can('scheduling.type.admin');
        return {
          meeting: m,
          kinds: await context.meetings.kinds(),
          needs: await Promise.all(
            types.map(async (x) => ({
              scheduleKey: x.key,
              name: x.name,
              needed: over.find((o) => o.scheduleTypeId === x.id)?.needed ?? !x.skipKinds.includes(m.kind),
              overridden: over.some((o) => o.scheduleTypeId === x.id),
              skipKinds: x.skipKinds,
              canEdit: admin || (await context.can(MANAGE, x.key)),
            })),
          ),
          admin,
        };
      }),
    save: api
      .can('scheduling.access')
      .input(
        z.object({
          meetingId: z.string(),
          title: z.string().nullable(),
          location: z.string().nullable(),
          note: z.string().nullable(),
          kind: z.string(),
          startsAt: z.date(),
          endsAt: z.date(),
          cancelled: z.boolean(),
          emailEveryone: z.boolean().default(false),
          needs: z.array(z.object({ scheduleKey: z.string(), needed: z.boolean() })),
        }),
      )
      .handler(async ({ context, input }) => {
        await requireEditor(context);
        const before = await context.meetings.get(input.meetingId);
        if (!before) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
        const types = await ensureTypes(context);
        const managedKeys = new Set<string>();
        for (const x of types) if (await context.can(MANAGE, x.key)) managedKeys.add(x.key);
        const admin = await context.can('scheduling.type.admin');
        const problem = meetingEditProblem(
          { admin, managedKeys },
          {
            title: before.title,
            location: before.location,
            note: before.note,
            kind: before.kind,
            startsAt: before.startsAt,
            endsAt: before.endsAt,
            cancelled: before.status === 'cancelled',
          },
          input,
        );
        if (problem) throw new ORPCError('FORBIDDEN', { message: problem });
        if (admin) {
          await context.meetings.update(input.meetingId, {
            title: input.title,
            location: input.location,
            ...(input.cancelled ? {} : { note: input.note }),
            kind: input.kind,
            startsAt: input.startsAt,
            endsAt: input.endsAt,
          });
          if (input.cancelled && before.status !== 'cancelled')
            await context.meetings.cancel(input.meetingId, { note: input.note ?? undefined, notify: input.emailEveryone });
          else if (input.cancelled) await context.meetings.update(input.meetingId, { note: input.note });
          else if (before.status === 'cancelled') await context.meetings.uncancel(input.meetingId);
        }
        await context.tx(async (tx) => {
          const m = await context.meetings.get(input.meetingId);
          for (const n of input.needs) {
            const type = types.find((x) => x.key === n.scheduleKey);
            if (!type || !m) continue;
            await tx
              .delete(t.meetingNeed)
              .where(and(eq(t.meetingNeed.meetingId, input.meetingId), eq(t.meetingNeed.scheduleTypeId, type.id)));
            if (n.needed === !type.skipKinds.includes(m.kind)) continue;
            await tx
              .insert(t.meetingNeed)
              .values({ communityId: context.communityId, meetingId: input.meetingId, scheduleTypeId: type.id, needed: n.needed });
          }
          await context.events.publish(tx, 'meeting.changed', { meetingIds: [input.meetingId], reason: 'Meeting edited' });
        });
      }),
  },

  /* ---- admin ---- */
  admin: {
    kinds: api.can('scheduling.type.admin').handler(({ context }) => context.meetings.kinds()),
    saveType: api
      .can('scheduling.type.admin')
      .input(TypeInput.extend({ key: z.string() }))
      .handler(async ({ context, input }) => {
        const { key, ...rest } = input;
        for (const c of rest.constraints) {
          const schema = constraintParams[c.plugin as keyof typeof constraintParams];
          if (!schema) throw new ORPCError('BAD_REQUEST', { message: `Unknown rule ${c.plugin}` });
          schema.parse(c.params);
        }
        const type = await getType(context, key);
        await context.tx((tx) => tx.update(t.scheduleType).set(rest).where(eq(t.scheduleType.id, type.id)));
      }),
    createType: api
      .can('scheduling.type.admin')
      .input(z.object({ name: z.string().min(1).max(60), assigneeKind: z.enum(['person', 'household']) }))
      .handler(async ({ context, input }) => {
        const types = await ensureTypes(context);
        const slug =
          input.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'schedule';
        let key = slug;
        for (let i = 2; types.some((x) => x.key === key); i++) key = `${slug}-${i}`;
        await context.tx((tx) =>
          tx.insert(t.scheduleType).values({
            communityId: context.communityId,
            key,
            name: input.name,
            assigneeKind: input.assigneeKind,
            slots: 1,
            constraints: [
              { plugin: 'available', params: {} },
              { plugin: 'fairLoad', params: { windowWeeks: 26, weight: 10 } },
            ],
            skipKinds: [],
            fragmentKey: key,
            fragmentLabel: input.name.toUpperCase(),
            fragmentOrder: 60 + types.length,
            hue: 'slate',
            position: types.length,
          }),
        );
        return { key };
      }),
    coordinators: api
      .can('scheduling.type.admin')
      .input(z.object({ scheduleKey: z.string() }))
      .handler(async ({ context, input }) => (await coordinatorsOf(context, input.scheduleKey)).map((p) => personName(context, p))),
  },
};

/* ------------------------- helpers used by procedures ------------------------- */

async function myCells(ctx: ModuleContext, meetingIds: string[], types: Awaited<ReturnType<typeof ensureTypes>>) {
  const me = ctx.user?.personId;
  const out = new Map<string, string[]>();
  if (!me) return out;
  const mine = new Set(await myHouseholdIds(ctx, me));
  for (const r of await publishedFor(ctx, meetingIds)) {
    if (!(r.personId === me || (r.householdId && mine.has(r.householdId)))) continue;
    const key = types.find((x) => x.id === r.scheduleTypeId)?.fragmentKey;
    if (key) out.set(r.meetingId, [...(out.get(r.meetingId) ?? []), key]);
  }
  return out;
}

async function releaseSlot(ctx: ModuleContext, assignmentId: string, personId: string) {
  const a = await ctx.tx((tx) =>
    tx
      .select()
      .from(t.assignment)
      .where(eq(t.assignment.id, assignmentId))
      .then((r) => r[0] ?? null),
  );
  if (!a) return { ok: true as const, already: true };
  const mine = new Set(await myHouseholdIds(ctx, personId));
  if (!(a.personId === personId || (a.householdId && mine.has(a.householdId))))
    throw new ORPCError('FORBIDDEN', { message: 'This is not your assignment' });
  const m = await ctx.meetings.get(a.meetingId);
  if (!m) return { ok: true as const, already: true };
  if (m.startsAt < ctx.now()) throw new ORPCError('BAD_REQUEST', { message: 'That meeting has already started' });
  const type = (await ensureTypes(ctx)).find((x) => x.id === a.scheduleTypeId);
  await ctx.tx(async (tx) => {
    await tx
      .delete(t.assignment)
      .where(
        and(eq(t.assignment.meetingId, a.meetingId), eq(t.assignment.scheduleTypeId, a.scheduleTypeId), eq(t.assignment.slot, a.slot)),
      );
    await tx
      .insert(t.unavailable)
      .values({
        communityId: ctx.communityId,
        meetingId: a.meetingId,
        ...(a.personId ? { personId: a.personId } : { householdId: a.householdId }),
      } as never)
      .onConflictDoNothing();
    await ctx.events.publish(tx, 'meeting.changed', { meetingIds: [a.meetingId], reason: "Can't make it" });
  });
  if (type?.setsLocation && a.householdId) {
    const addr = (await ctx.directory.getHousehold(a.householdId))?.address;
    if (addr && m.location === addr) await ctx.meetings.update(a.meetingId, { location: null });
  }
  await syncSchedulePage(ctx);
  if (type) {
    const tz = await tzOf(ctx);
    const who = await ctx.directory.getPerson(personId);
    for (const c of await coordinatorsOf(ctx, type.key))
      await ctx.notify.send(
        'scheduling.cant_make_it',
        { personId: c.id },
        {
          who: who ? personName(ctx, who) : 'Someone',
          schedule: type.name,
          date: fmtDay(m.startsAt, tz),
          url: `${appUrl()}/scheduling/board/${type.key}`,
        },
      );
  }
  return { ok: true as const, already: false };
}

async function setUnavailable(
  ctx: ModuleContext,
  kind: 'person' | 'household',
  assigneeId: string,
  rangeIds: string[],
  unavailableIds: string[],
  source: 'app' | 'email',
) {
  const col = kind === 'person' ? t.unavailable.personId : t.unavailable.householdId;
  await ctx.tx(async (tx) => {
    if (rangeIds.length) await tx.delete(t.unavailable).where(and(eq(col, assigneeId), inArray(t.unavailable.meetingId, rangeIds)));
    for (const meetingId of unavailableIds.filter((x) => rangeIds.includes(x)))
      await tx
        .insert(t.unavailable)
        .values({
          communityId: ctx.communityId,
          meetingId,
          source,
          ...(kind === 'person' ? { personId: assigneeId } : { householdId: assigneeId }),
        })
        .onConflictDoNothing();
  });
}

async function availabilityInfo(ctx: ModuleContext, requestId: string, personId: string, focus: string | null) {
  const [req] = await ctx.tx((tx) => tx.select().from(t.availabilityRequest).where(eq(t.availabilityRequest.id, requestId)));
  if (!req) return { ok: false as const };
  const type = (await ensureTypes(ctx)).find((x) => x.id === req.scheduleTypeId);
  if (!type) return { ok: false as const };
  const roster = await ctx.tx((tx) => tx.select().from(t.rosterEntry).where(eq(t.rosterEntry.scheduleTypeId, type.id)));
  const hhId = (await myHouseholdIds(ctx, personId))[0] ?? null;
  const assigneeId = type.assigneeKind === 'person' ? personId : hhId;
  if (!assigneeId || !roster.some((r) => (r.personId ?? r.householdId) === assigneeId)) return { ok: false as const };
  const all = await ctx.meetings.list({ from: req.fromDate, to: req.toDate });
  const needs = all.length
    ? await ctx.tx((tx) =>
        tx
          .select()
          .from(t.meetingNeed)
          .where(
            inArray(
              t.meetingNeed.meetingId,
              all.map((m) => m.id),
            ),
          ),
      )
    : [];
  const overrides = new Map(needs.map((n) => [`${n.meetingId}|${n.scheduleTypeId}`, n.needed] as const));
  const meetings = all.filter((m) => (overrides.get(`${m.id}|${type.id}`) ?? !type.skipKinds.includes(m.kind)) === true);
  const rows = meetings.length
    ? await ctx.tx((tx) =>
        tx
          .select()
          .from(t.unavailable)
          .where(
            inArray(
              t.unavailable.meetingId,
              meetings.map((m) => m.id),
            ),
          ),
      )
    : [];
  const tz = await tzOf(ctx);
  const away = new Set(rows.filter((r) => (r.personId ?? r.householdId) === assigneeId).map((r) => r.meetingId));
  if (focus) away.add(focus);
  return {
    ok: true as const,
    schedule: type.name,
    assigneeKind: type.assigneeKind,
    assigneeId,
    replyBy: req.replyBy,
    meetings: meetings.map((m) => ({ id: m.id, day: fmtDay(m.startsAt, tz), unavailable: away.has(m.id) })),
  };
}

export { currentRows };
export type { Loaded };
