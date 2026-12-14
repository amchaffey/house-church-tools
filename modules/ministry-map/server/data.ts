import type { Db, ModuleContext } from '@hct/kernel-sdk';
import { ORPCError } from '@hct/kernel-sdk';
import { and, asc, eq, inArray, isNull } from '@hct/kernel-sdk/db';
import {
  MinistryMapSettings,
  type Side,
  sideOf,
  type ConnectionDto,
  type GroupDto,
  type MapData,
  type PersonDto,
  type TierDto,
} from '../shared/index.ts';
import { connection, dgroup, discipleship, placement, tier } from './schema.ts';

export const DEFAULT_TIERS = [
  { name: 'D-Group', description: 'Meeting in a discipleship group', holdsGroups: true, overlooked: true },
  { name: 'Invest', description: 'Close, regular, investing in each other', holdsGroups: false, overlooked: true },
  { name: 'Involve', description: 'Involved in the life of the church', holdsGroups: false, overlooked: true },
  { name: 'Invite', description: 'Invited, coming sometimes', holdsGroups: false, overlooked: true },
  { name: 'Intercede', description: 'We pray for them', holdsGroups: false, overlooked: false },
];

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
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    side: sideOf(r.splitValue) ?? 'male',
    leaderPersonId: r.leaderPersonId,
    sort: r.sort,
  }));
}

/** The whole live map in one call: placements, every connection of the house church, D-Groups. Archived people are left out. */
export async function loadMap(ctx: ModuleContext): Promise<MapData> {
  await ensureTiers(ctx);
  const settings = await getSettings(ctx);
  const base = await ctx.tx(async (tx) => {
    const [tiers, groups, places, manual, conns] = await Promise.all([
      loadTiers(tx, ctx.communityId),
      loadGroups(tx, ctx.communityId),
      tx.select().from(placement).where(eq(placement.communityId, ctx.communityId)),
      tx.select().from(discipleship).where(eq(discipleship.communityId, ctx.communityId)),
      tx.select().from(connection).where(eq(connection.communityId, ctx.communityId)),
    ]);
    return { tiers, groups, places, manual, conns };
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
      side: sideOf(p.gender),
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

/** A message when some member of this group is not on `side`; else null. Used before changing a group's side. */
export async function sideConflict(ctx: ModuleContext, group: { id: string; name: string }, side: Side): Promise<string | null> {
  const places = await ctx.tx((tx) =>
    tx
      .select({ personId: placement.personId })
      .from(placement)
      .where(and(eq(placement.communityId, ctx.communityId), eq(placement.dgroupId, group.id))),
  );
  if (!places.length) return null;
  for (const p of await ctx.directory.getPeople(places.map((x) => x.personId))) {
    if (!p.archivedAt && sideOf(p.gender) !== side) {
      return `${p.firstName} ${p.lastName} is in ${group.name} but is not on that side. Move them out first.`;
    }
  }
  return null;
}
