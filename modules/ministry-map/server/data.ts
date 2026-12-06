import type { Db, ModuleContext, Person } from '@hct/kernel-sdk';
import { ORPCError } from '@hct/kernel-sdk';
import { and, asc, eq, inArray, isNull } from '@hct/kernel-sdk/db';
import {
  MinistryMapSettings,
  type ConnectionDto,
  type GroupDto,
  type MapData,
  type PersonDto,
  type SessionDto,
  type TierDto,
} from '../shared/index.ts';
import { connection, dgroup, discipleship, placement, session, tier } from './schema.ts';

export const DEFAULT_TIERS = [
  { name: 'D-Group', description: 'Meeting in a discipleship group', holdsGroups: true, overlooked: true },
  { name: 'Invest', description: 'Close, regular, investing in each other', holdsGroups: false, overlooked: true },
  { name: 'Involve', description: 'Involved in the life of the church', holdsGroups: false, overlooked: true },
  { name: 'Invite', description: 'Invited, coming sometimes', holdsGroups: false, overlooked: true },
  { name: 'Intercede', description: 'We pray for them', holdsGroups: false, overlooked: false },
];

export const normSplit = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  return s === '' ? null : s;
};

export function splitValueOf(p: Pick<Person, 'gender' | 'custom'>, field: string): string | null {
  return normSplit(field === 'gender' ? p.gender : p.custom?.[field]);
}

export async function getSettings(ctx: ModuleContext): Promise<MinistryMapSettings> {
  return MinistryMapSettings.parse(await ctx.settings.get());
}

/** Seed the five default tiers the first time a house church opens the tool. */
export async function ensureTiers(ctx: ModuleContext) {
  await ctx.tx(async (tx) => {
    const have = await tx.select({ id: tier.id }).from(tier).where(eq(tier.communityId, ctx.communityId)).limit(1);
    if (have.length) return;
    await tx
      .insert(tier)
      .values(DEFAULT_TIERS.map((t, i) => ({ ...t, communityId: ctx.communityId, sort: i })))
      .onConflictDoNothing();
  });
}

export const toSession = (r: typeof session.$inferSelect): SessionDto => ({
  id: r.id,
  name: r.name,
  status: r.status,
  startedAt: r.startedAt,
  closedAt: r.closedAt,
});

export async function loadTiers(tx: Db, communityId: string): Promise<TierDto[]> {
  const rows = await tx.select().from(tier).where(eq(tier.communityId, communityId)).orderBy(asc(tier.sort), asc(tier.name));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    sort: r.sort,
    holdsGroups: r.holdsGroups,
    overlooked: r.overlooked,
  }));
}

export async function loadGroups(tx: Db, communityId: string): Promise<GroupDto[]> {
  const rows = await tx
    .select()
    .from(dgroup)
    .where(and(eq(dgroup.communityId, communityId), isNull(dgroup.archivedAt)))
    .orderBy(asc(dgroup.sort), asc(dgroup.name));
  return rows.map((r) => ({ id: r.id, name: r.name, splitValue: r.splitValue, leaderPersonId: r.leaderPersonId, sort: r.sort }));
}

/** The whole map for one session (or none), in one call. Archived people are left out. */
export async function loadMap(ctx: ModuleContext, sessionId?: string | null): Promise<MapData> {
  await ensureTiers(ctx);
  const settings = await getSettings(ctx);
  const base = await ctx.tx(async (tx) => {
    const [open] = await tx
      .select()
      .from(session)
      .where(and(eq(session.communityId, ctx.communityId), eq(session.status, 'open')));
    let current = open;
    if (sessionId) {
      const [s] = await tx
        .select()
        .from(session)
        .where(and(eq(session.communityId, ctx.communityId), eq(session.id, sessionId)));
      current = s;
    }
    const [tiers, groups, places, manual, conns] = await Promise.all([
      loadTiers(tx, ctx.communityId),
      loadGroups(tx, ctx.communityId),
      tx.select().from(placement).where(eq(placement.communityId, ctx.communityId)),
      tx.select().from(discipleship).where(eq(discipleship.communityId, ctx.communityId)),
      current ? tx.select().from(connection).where(eq(connection.sessionId, current.id)) : Promise.resolve([]),
    ]);
    return { open, current, tiers, groups, places, manual, conns };
  });
  const persons = await ctx.directory.getPeople(base.places.map((p) => p.personId));
  const live = new Map(persons.filter((p) => !p.archivedAt).map((p) => [p.id, p]));
  const people: PersonDto[] = [];
  for (const pl of base.places) {
    const p = live.get(pl.personId);
    if (!p) continue;
    people.push({
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      gender: p.gender,
      splitValue: splitValueOf(p, settings.split.field),
      status: p.status,
      tierId: pl.tierId,
      dgroupId: pl.dgroupId,
      sort: pl.sort,
    });
  }
  const connections: ConnectionDto[] = base.conns
    .filter((c) => live.has(c.aId) && live.has(c.bId))
    .map((c) => ({ a: c.aId, b: c.bId, kind: c.kind, note: c.note }));
  return {
    session: base.current ? toSession(base.current) : null,
    openSession: base.open ? toSession(base.open) : null,
    tiers: base.tiers,
    groups: base.groups,
    people,
    connections,
    disciples: base.manual
      .filter((d) => live.has(d.makerId) && live.has(d.discipleId))
      .map((d) => ({ makerId: d.makerId, discipleId: d.discipleId })),
    settings,
  };
}

export { inArray };

/** Every id must be a live (not archived) person of this house church. */
export async function assertPeople(ctx: ModuleContext, ids: string[]) {
  const uniq = [...new Set(ids)];
  const found = (await ctx.directory.getPeople(uniq)).filter((p) => !p.archivedAt);
  if (found.length !== uniq.length) throw new ORPCError('BAD_REQUEST', { message: 'That person was not found' });
  return found;
}

/** A message when some member of these groups would not match the group's split value under `field`; else null. */
export async function splitConflict(
  ctx: ModuleContext,
  field: string,
  groups: { id: string; name: string; splitValue: string }[],
): Promise<string | null> {
  if (!groups.length) return null;
  const places = await ctx.tx((tx) =>
    tx
      .select({ personId: placement.personId, dgroupId: placement.dgroupId })
      .from(placement)
      .where(
        and(
          eq(placement.communityId, ctx.communityId),
          inArray(
            placement.dgroupId,
            groups.map((g) => g.id),
          ),
        ),
      ),
  );
  if (!places.length) return null;
  const people = new Map((await ctx.directory.getPeople(places.map((p) => p.personId))).map((p) => [p.id, p]));
  for (const pl of places) {
    const g = groups.find((x) => x.id === pl.dgroupId);
    const p = people.get(pl.personId);
    if (g && p && !p.archivedAt && splitValueOf(p, field) !== g.splitValue) {
      return `${p.firstName} ${p.lastName} is in ${g.name} but does not match its split. Move them out first.`;
    }
  }
  return null;
}
