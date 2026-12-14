import { personRef } from '@hct/contracts';
import { defineModule } from '@hct/kernel-sdk';
import { and, eq, inArray, isNull } from '@hct/kernel-sdk/db';
import { MinistryMapSettings, personName } from '../shared/index.ts';
import { allDisciples } from '../shared/graph.ts';
import { loadMap } from './data.ts';
import { router } from './router.ts';
import * as tables from './schema.ts';
import { dgroup, discipleship, placement, tier } from './schema.ts';

/** Refs saved while the tool had sessions. Kept so old notes still resolve. */
const OLD_SESSION_REF = 'ministrymap.session';

export default defineModule({
  id: 'ministry-map',
  permissions: {
    'ministry-map.access': { label: 'Use Ministry Map' },
  },
  db: tables,
  defaultGrants: { leaders: ['ministry-map.access'] },
  settings: MinistryMapSettings,
  provides: {
    /** Tier, D-Group, disciple-makers and connections. Sensitive: never in the prayer email. */
    'profile.summary': async ({ personId, viewerId, context }, ctx) => {
      if (context !== 'profile') return [];
      if (!(await ctx.personCan(viewerId, 'ministry-map.access'))) return [];
      const data = await loadMap(ctx);
      const me = data.people.find((p) => p.id === personId);
      if (!me) return [];
      const tier = data.tiers.find((t) => t.id === me.tierId);
      const group = data.groups.find((g) => g.id === me.dgroupId);
      const byId = new Map(data.people.map((p) => [p.id, p]));
      const makers = allDisciples(data)
        .filter((l) => l.discipleId === personId)
        .map((l) => byId.get(l.makerId))
        .filter((p) => !!p)
        .map((p) => personName(p));
      const items = [{ label: 'Tier', text: tier?.name ?? '' }];
      if (group) items.push({ label: 'D-Group', text: group.name });
      if (makers.length) items.push({ label: makers.length > 1 ? 'Disciple-makers' : 'Disciple-maker', text: makers.join(', ') });
      const others = data.connections
        .filter((c) => c.kind === 'connection' && (c.a === personId || c.b === personId))
        .map((c) => byId.get(c.a === personId ? c.b : c.a))
        .filter((p) => !!p)
        .map((p) => personName(p));
      items.push({ label: 'Connections', text: others.length ? others.join(', ') : 'No connections' });
      return [{ module: 'ministry-map', title: 'Ministry Map', sensitive: true, items }];
    },

    /** A maker's disciples: D-Group members (if they lead one) and manual links, deduped, archived people left out. */
    'relations.disciplesOf': async ({ makerPersonId }, ctx) => {
      const rows = await ctx.tx(async (tx) => {
        const placed = async (ids: string[]) =>
          ids.length
            ? new Set(
                (
                  await tx
                    .select({ id: placement.personId })
                    .from(placement)
                    .where(and(eq(placement.communityId, ctx.communityId), inArray(placement.personId, ids)))
                ).map((r) => r.id),
              )
            : new Set<string>();
        // an unplaced maker is off the map: no links
        if (!(await placed([makerPersonId])).has(makerPersonId)) return { members: [], manual: [] };
        const groups = await tx
          .select({ id: dgroup.id })
          .from(dgroup)
          .where(and(eq(dgroup.communityId, ctx.communityId), eq(dgroup.leaderPersonId, makerPersonId), isNull(dgroup.archivedAt)));
        const members = groups.length
          ? await tx
              .select({ id: placement.personId })
              .from(placement)
              .innerJoin(tier, and(eq(tier.id, placement.tierId), eq(tier.holdsGroups, true)))
              .where(
                and(
                  eq(placement.communityId, ctx.communityId),
                  inArray(
                    placement.dgroupId,
                    groups.map((g) => g.id),
                  ),
                ),
              )
          : [];
        const manual = await tx
          .select({ id: discipleship.discipleId })
          .from(discipleship)
          .where(and(eq(discipleship.communityId, ctx.communityId), eq(discipleship.makerId, makerPersonId)));
        const manualPlaced = await placed(manual.map((m) => m.id));
        return {
          members: members.map((m) => m.id).filter((x) => x !== makerPersonId),
          manual: manual.map((m) => m.id).filter((id) => manualPlaced.has(id)),
        };
      });
      const via = new Map<string, 'dgroup' | 'map'>();
      for (const id of rows.manual) via.set(id, 'map');
      for (const id of rows.members) via.set(id, 'dgroup');
      const live = await ctx.directory.getPeople([...via.keys()]);
      return live.filter((p) => !p.archivedAt).map((p) => ({ person: personRef(p.id), via: via.get(p.id) ?? ('map' as const) }));
    },

    /** Old notes and prayer requests point at a session that no longer exists: send them to the map. */
    'refs.resolve': async ({ refs }) =>
      refs.filter((r) => r.type === OLD_SESSION_REF).map((ref) => ({ ref, label: 'Ministry Map', href: '/ministry-map' })),
  },
  api: router,
});
