import type { Household, ModuleContext, Person } from '@hct/kernel-sdk';
import { eq, inArray } from '@hct/kernel-sdk/db';
import { type MeetingSummary } from '@hct/contracts';
import { CHILD_MAX_AGE, ageOn } from '../shared/index.ts';
import { DEFAULT_TYPES } from './defaults.ts';
import type { Assignee, Plan, Problem } from './engine/types.ts';
import { DAY, key } from './engine/types.ts';
import * as t from './schema.ts';

export type TypeRow = typeof t.scheduleType.$inferSelect;
export type AssignmentRow = typeof t.assignment.$inferSelect;

export const personName = (ctx: ModuleContext, p: Pick<Person, 'firstName' | 'lastName'>) => ctx.directory.displayName(p);

/** Seed the four default schedule types the first time a house church uses Scheduling. */
export async function ensureTypes(ctx: ModuleContext): Promise<TypeRow[]> {
  const existing = await ctx.tx((tx) =>
    tx.select().from(t.scheduleType).where(eq(t.scheduleType.communityId, ctx.communityId)).orderBy(t.scheduleType.position),
  );
  if (existing.length) return existing;
  await ctx.tx((tx) =>
    tx
      .insert(t.scheduleType)
      .values(DEFAULT_TYPES.map((d, position) => ({ ...d, communityId: ctx.communityId, position })))
      .onConflictDoNothing(),
  );
  return ctx.tx((tx) =>
    tx.select().from(t.scheduleType).where(eq(t.scheduleType.communityId, ctx.communityId)).orderBy(t.scheduleType.position),
  );
}

export async function getType(ctx: ModuleContext, scheduleKey: string): Promise<TypeRow> {
  const types = await ensureTypes(ctx);
  const row = types.find((x) => x.key === scheduleKey);
  if (!row) throw new Error('Schedule not found');
  return row;
}

/** Current plan per (meeting, slot): the draft row if there is one, else the published row. */
export function currentRows(rows: AssignmentRow[]): Map<string, AssignmentRow> {
  const out = new Map<string, AssignmentRow>();
  for (const r of rows) {
    const k = `${r.meetingId}|${r.scheduleTypeId}|${r.slot}`;
    const cur = out.get(k);
    if (!cur || (r.state === 'draft' && cur.state === 'published')) out.set(k, r);
  }
  return out;
}
export const assigneeIdOf = (r: Pick<AssignmentRow, 'personId' | 'householdId'>) => r.personId ?? r.householdId ?? null;

export type Need = { needed: true } | { needed: false; reason: string };

export function needFor(type: TypeRow, m: MeetingSummary, overrides: Map<string, boolean>): Need {
  if (m.status === 'cancelled') return { needed: false, reason: 'Cancelled' };
  const o = overrides.get(`${m.id}|${type.id}`);
  if (o !== undefined) return o ? { needed: true } : { needed: false, reason: 'Not needed' };
  if (type.skipKinds.includes(m.kind)) return { needed: false, reason: 'Skipped for this kind' };
  return { needed: true };
}

export interface Loaded {
  type: TypeRow;
  types: TypeRow[];
  meetings: (MeetingSummary & { need: Need })[];
  problem: Problem;
  rows: AssignmentRow[];
  /** current row by `${meetingId}|${slot}` for this type */
  current: Map<string, AssignmentRow>;
  assignees: Map<string, Assignee>;
  households: Household[];
  people: Map<string, Person>;
  kidsInCare: Map<string, string[]>;
  needs: Map<string, boolean>;
}

const ageOk = (p: Person, on: Date, tz: string) => !!p.birthday && ageOn(p.birthday, on, tz) <= CHILD_MAX_AGE;

/** Load everything the engine needs for one schedule type over a range. */
export async function load(ctx: ModuleContext, type: TypeRow, from: Date, to: Date): Promise<Loaded> {
  const types = await ensureTypes(ctx);
  const tz = (await ctx.community()).timezone;
  const fair = (type.constraints as { plugin: string; params: { windowWeeks?: number } }[]).find((c) => c.plugin === 'fairLoad');
  const windowWeeks = fair?.params?.windowWeeks ?? 26;
  const histFrom = new Date(from.getTime() - windowWeeks * 7 * DAY);
  const all = await ctx.meetings.list({ from: histFrom, to: new Date(to.getTime() + 8 * 7 * DAY), includeCancelled: true, limit: 1000 });
  const inRange = all.filter((m) => m.startsAt >= from && m.startsAt <= to);
  const date = new Map(all.map((m) => [m.id, m.startsAt] as const));

  const data = await ctx.tx(async (tx) => {
    const ids = all.map((m) => m.id);
    const [roster, unav, rows, needRows, care] = await Promise.all([
      tx.select().from(t.rosterEntry).where(eq(t.rosterEntry.scheduleTypeId, type.id)),
      ids.length ? tx.select().from(t.unavailable).where(inArray(t.unavailable.meetingId, ids)) : [],
      ids.length ? tx.select().from(t.assignment).where(inArray(t.assignment.meetingId, ids)) : [],
      ids.length ? tx.select().from(t.meetingNeed).where(inArray(t.meetingNeed.meetingId, ids)) : [],
      tx.select().from(t.childCare).where(eq(t.childCare.communityId, ctx.communityId)),
    ]);
    return { roster, unav, rows, needRows, care };
  });

  const households = await ctx.directory.listHouseholds();
  const hhById = new Map(households.map((h) => [h.id, h]));
  const hhOfPerson = new Map<string, Household>();
  for (const h of households) for (const m of h.members) if (!hhOfPerson.has(m.personId)) hhOfPerson.set(m.personId, h);
  const personIds = new Set<string>(data.roster.flatMap((r) => (r.personId ? [r.personId] : [])));
  for (const h of households) for (const m of h.members) personIds.add(m.personId);
  const people = new Map((await ctx.directory.getPeople([...personIds])).map((p) => [p.id, p] as const));

  const assignees = new Map<string, Assignee>();
  for (const r of data.roster) {
    if (r.personId) {
      const p = people.get(r.personId);
      if (!p || p.archivedAt) continue;
      assignees.set(p.id, {
        id: p.id,
        name: personName(ctx, p),
        kind: 'person',
        personIds: [p.id],
        gender: p.gender,
        householdId: hhOfPerson.get(p.id)?.id ?? null,
      });
    } else if (r.householdId) {
      const h = hhById.get(r.householdId);
      if (!h) continue;
      assignees.set(h.id, {
        id: h.id,
        name: h.name,
        kind: 'household',
        personIds: h.members.filter((m) => m.role === 'adult').map((m) => m.personId),
        gender: null,
        householdId: h.id,
      });
    }
  }

  const needs = new Map(data.needRows.map((n) => [`${n.meetingId}|${n.scheduleTypeId}`, n.needed] as const));
  const meetings = inRange.map((m) => ({ ...m, need: needFor(type, m, needs) }));
  const needed = meetings.filter((m) => m.need.needed);

  const current = currentRows(data.rows.filter((r) => r.scheduleTypeId === type.id));
  const curForType = new Map<string, AssignmentRow>();
  for (const [k, r] of current) curForType.set(`${r.meetingId}|${r.slot}`, r);

  const unavailable = new Set<string>();
  for (const u of data.unav) {
    const id = u.personId ?? u.householdId;
    if (id && assignees.has(id)) unavailable.add(key(u.meetingId, id));
  }

  const fixed = new Map<string, string[]>();
  for (const m of needed)
    for (let slot = 1; slot <= type.slots; slot++) {
      const r = curForType.get(`${m.id}|${slot}`);
      const id = r && assigneeIdOf(r);
      if (r && id && (r.locked || r.state === 'published')) fixed.set(m.id, [...(fixed.get(m.id) ?? []), id]);
    }

  const others = new Map<string, Map<string, Set<string>>>();
  for (const o of types) {
    if (o.id === type.id) continue;
    const map = new Map<string, Set<string>>();
    for (const r of currentRows(data.rows.filter((x) => x.scheduleTypeId === o.id)).values()) {
      const id = assigneeIdOf(r);
      if (!id) continue;
      const ps = r.personId
        ? [r.personId]
        : (hhById
            .get(r.householdId as string)
            ?.members.filter((m) => m.role === 'adult')
            .map((m) => m.personId) ?? []);
      const s = map.get(r.meetingId) ?? new Set<string>();
      for (const p of ps) s.add(p);
      map.set(r.meetingId, s);
    }
    others.set(o.key, map);
  }

  const designated = new Set(data.care.map((c) => c.personId));
  const parents = new Map<string, Set<string>>();
  const inCare = new Map<string, number>();
  const kidsInCare = new Map<string, string[]>();
  for (const m of meetings) {
    const kids: string[] = [];
    const parentPersons = new Set<string>();
    const parentHouseholds = new Set<string>();
    for (const h of households) {
      const hk = h.members
        .filter((x) => x.role === 'child' && designated.has(x.personId))
        .map((x) => people.get(x.personId))
        .filter((p): p is Person => !!p && ageOk(p, m.startsAt, tz));
      if (!hk.length) continue;
      kids.push(...hk.map((p) => personName(ctx, p)));
      parentHouseholds.add(h.id);
      for (const a of h.members) if (a.role === 'adult') parentPersons.add(a.personId);
    }
    const set = new Set<string>();
    for (const a of assignees.values()) if (a.kind === 'person' ? parentPersons.has(a.id) : parentHouseholds.has(a.id)) set.add(a.id);
    parents.set(m.id, set);
    inCare.set(m.id, kids.length);
    kidsInCare.set(m.id, kids);
  }

  const history = new Map<string, number>();
  const priorDates = new Map<string, Date[]>();
  for (const r of data.rows) {
    if (r.scheduleTypeId !== type.id || r.state !== 'published') continue;
    const d = date.get(r.meetingId);
    const id = assigneeIdOf(r);
    if (!d || !id || d >= from) continue;
    if (d >= histFrom) history.set(id, (history.get(id) ?? 0) + 1);
    priorDates.set(id, [...(priorDates.get(id) ?? []), d]);
  }

  const problem: Problem = {
    scheduleKey: type.key,
    scheduleNames: new Map(types.map((x) => [x.key, x.name])),
    slots: type.slots,
    meetings: needed.map((m) => ({ id: m.id, startsAt: m.startsAt })),
    assignees: [...assignees.values()],
    unavailable,
    fixed,
    others,
    parents,
    inCare,
    history,
    priorDates,
  };
  return {
    type,
    types,
    meetings,
    problem,
    rows: data.rows.filter((r) => r.scheduleTypeId === type.id),
    current: curForType,
    assignees,
    households,
    people,
    kidsInCare,
    needs,
  };
}

/** The plan as the board shows it: draft over published. Only needed meetings. */
export function planOf(l: Loaded): Plan {
  const slots = new Map<string, string[]>();
  for (const m of l.problem.meetings) {
    const ids: string[] = [];
    for (let s = 1; s <= l.type.slots; s++) {
      const r = l.current.get(`${m.id}|${s}`);
      const id = r && assigneeIdOf(r);
      if (id) ids.push(id);
    }
    if (ids.length) slots.set(m.id, ids);
  }
  return { slots };
}
