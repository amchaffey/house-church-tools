import { ORPCError, api } from '@hct/kernel-sdk';
import { and, asc, eq, inArray, sql } from '@hct/kernel-sdk/db';
import { count } from 'drizzle-orm';
import { z } from 'zod';
import {
  ConnectionInput,
  ConnectionRef,
  DGroupInput,
  DiscipleInput,
  Gender,
  MinistryMapSettings,
  PlacementApply,
  TierInput,
  pair,
  sideLabel,
  sideOf,
} from '../shared/index.ts';
import { assertPeople, ensureTiers, loadGroups, loadMap, loadTiers, sideConflict } from './data.ts';
import { connection, dgroup, discipleship, placement, tier } from './schema.ts';

const A = 'ministry-map.access';
const id = z.object({ id: z.string() });

export const router = {
  /* ---------- the map ---------- */
  map: {
    get: api.can(A).handler(({ context }) => loadMap(context)),
  },

  /** Dashboard tile status: people on the map and connections. */
  status: api.can(A).handler(async ({ context }) => {
    const data = await loadMap(context);
    return { people: data.people.length, connections: data.connections.filter((c) => c.kind === 'connection').length };
  }),

  /* ---------- placements (idempotent: absolute state in, same state out) ---------- */
  placement: {
    apply: api
      .can(A)
      .input(PlacementApply)
      .handler(async ({ context, input }) => {
        const ids = [...new Set(input.set.map((i) => i.personId))];
        const persons = new Map((await context.directory.getPeople(ids)).map((p) => [p.id, p]));
        await context.tx(async (tx) => {
          const tiers = new Map((await loadTiers(tx, context.communityId)).map((t) => [t.id, t]));
          const groups = new Map((await loadGroups(tx, context.communityId)).map((g) => [g.id, g]));
          for (const it of input.set) {
            const t = tiers.get(it.tierId);
            const p = persons.get(it.personId);
            if (!t) throw new ORPCError('BAD_REQUEST', { message: 'That tier no longer exists' });
            if (!p || p.archivedAt) throw new ORPCError('BAD_REQUEST', { message: 'That person was not found' });
            let dgroupId = t.holdsGroups ? it.dgroupId : null;
            if (dgroupId) {
              const g = groups.get(dgroupId);
              if (!g) throw new ORPCError('BAD_REQUEST', { message: 'That D-Group no longer exists' });
              if (g.side !== sideOf(p.gender)) {
                throw new ORPCError('BAD_REQUEST', { message: `${g.name} is for ${sideLabel(g.side)}` });
              }
            }
            dgroupId = dgroupId ?? null;
            await tx
              .insert(placement)
              .values({ personId: it.personId, communityId: context.communityId, tierId: it.tierId, dgroupId, sort: it.sort })
              .onConflictDoUpdate({
                target: placement.personId,
                set: { tierId: it.tierId, dgroupId, sort: it.sort, updatedAt: new Date() },
              });
          }
          if (input.remove.length) {
            await tx
              .delete(placement)
              .where(and(eq(placement.communityId, context.communityId), inArray(placement.personId, input.remove)));
          }
        });
      }),
  },

  /* ---------- connections (the live lines) ---------- */
  connection: {
    /** Add, or change the kind of the existing pair. Safe to repeat. */
    set: api
      .can(A)
      .input(ConnectionInput)
      .handler(async ({ context, input }) => {
        if (input.a === input.b) throw new ORPCError('BAD_REQUEST', { message: 'Pick two different people' });
        const [a, b] = pair(input.a, input.b);
        await assertPeople(context, [a, b]);
        await context.tx(async (tx) => {
          await tx
            .insert(connection)
            .values({
              communityId: context.communityId,
              aId: a,
              bId: b,
              kind: input.kind,
              note: input.note ?? '',
              createdBy: context.user.personId,
            })
            .onConflictDoUpdate({ target: [connection.communityId, connection.aId, connection.bId], set: { kind: input.kind } });
        });
      }),
    remove: api
      .can(A)
      .input(ConnectionRef)
      .handler(async ({ context, input }) => {
        const [a, b] = pair(input.a, input.b);
        await context.tx((tx) =>
          tx.delete(connection).where(and(eq(connection.communityId, context.communityId), eq(connection.aId, a), eq(connection.bId, b))),
        );
      }),
  },

  /* ---------- manual disciple links ---------- */
  disciple: {
    add: api
      .can(A)
      .input(DiscipleInput)
      .handler(async ({ context, input }) => {
        if (input.makerId === input.discipleId) throw new ORPCError('BAD_REQUEST', { message: 'Pick two different people' });
        await assertPeople(context, [input.makerId, input.discipleId]);
        await context.tx((tx) =>
          tx
            .insert(discipleship)
            .values({
              communityId: context.communityId,
              makerId: input.makerId,
              discipleId: input.discipleId,
              createdBy: context.user.personId,
            })
            .onConflictDoNothing(),
        );
      }),
    remove: api
      .can(A)
      .input(DiscipleInput)
      .handler(async ({ context, input }) => {
        await context.tx((tx) =>
          tx
            .delete(discipleship)
            .where(
              and(
                eq(discipleship.communityId, context.communityId),
                eq(discipleship.makerId, input.makerId),
                eq(discipleship.discipleId, input.discipleId),
              ),
            ),
        );
      }),
  },

  /* ---------- On the map: Directory search and quick-add ---------- */
  people: {
    search: api
      .can(A)
      .input(z.object({ q: z.string().trim().min(1).max(80) }))
      .handler(async ({ context, input }) => {
        const found = await context.directory.searchPeople(input.q, 12);
        const placed = await context.tx((tx) =>
          found.length
            ? tx
                .select({ id: placement.personId })
                .from(placement)
                .where(
                  and(
                    eq(placement.communityId, context.communityId),
                    inArray(
                      placement.personId,
                      found.map((p) => p.id),
                    ),
                  ),
                )
            : Promise.resolve([]),
        );
        const on = new Set(placed.map((p) => p.id));
        return found.map((p) => ({
          id: p.id,
          name: context.directory.displayName(p),
          status: p.status,
          gender: p.gender,
          onMap: on.has(p.id),
        }));
      }),
    /** A new Directory person with status Not attending, placed on the map. */
    create: api
      .can(A)
      .input(
        z.object({
          firstName: z.string().trim().min(1).max(60),
          lastName: z.string().trim().max(60).default(''),
          gender: Gender,
          tierId: z.string(),
          dgroupId: z.string().nullable().default(null),
        }),
      )
      .handler(async ({ context, input }) => {
        const [tiers, allGroups] = await context.tx(
          async (tx) => [await loadTiers(tx, context.communityId), await loadGroups(tx, context.communityId)] as const,
        );
        const tierRow = tiers.find((t) => t.id === input.tierId);
        if (!tierRow) throw new ORPCError('BAD_REQUEST', { message: 'That tier no longer exists' });
        const dgroupId = tierRow.holdsGroups ? input.dgroupId : null;
        if (dgroupId) {
          const g = allGroups.find((x) => x.id === dgroupId);
          if (!g || g.side !== input.gender) {
            throw new ORPCError('BAD_REQUEST', { message: 'That D-Group is for someone else. Pick another or leave it empty.' });
          }
        }
        const p = await context.directory.createPerson({
          firstName: input.firstName,
          lastName: input.lastName,
          gender: input.gender,
          status: 'not_attending',
        });
        await context.tx(async (tx) => {
          const [m] = await tx
            .select({ n: sql<number>`coalesce(max(${placement.sort}), -1)` })
            .from(placement)
            .where(and(eq(placement.communityId, context.communityId), eq(placement.tierId, input.tierId)));
          await tx.insert(placement).values({
            personId: p.id,
            communityId: context.communityId,
            tierId: input.tierId,
            dgroupId,
            sort: (m?.n ?? -1) + 1,
          });
        });
        return { id: p.id };
      }),
    /** Set Guy or Lady for someone whose gender is empty, so they show on a map. */
    setGender: api
      .can(A)
      .input(z.object({ personId: z.string(), gender: Gender }))
      .handler(async ({ context, input }) => {
        const [p] = await assertPeople(context, [input.personId]);
        if (sideOf(p?.gender) !== null)
          throw new ORPCError('CONFLICT', { message: 'This person already has a gender. Change it in People.' });
        await context.directory.updatePerson(input.personId, { gender: input.gender });
      }),
  },

  /* ---------- notes (kernel notes, from the side panel) ---------- */
  notes: {
    recent: api
      .can(A)
      .input(z.object({ personId: z.string() }))
      .handler(async ({ context, input }) => {
        await assertPeople(context, [input.personId]);
        const all = await context.notes.listFor(input.personId);
        return all.slice(0, 3).map((n) => ({ id: n.id, body: n.body, createdAt: n.createdAt, mine: n.authorId === context.user.personId }));
      }),
    add: api
      .can(A)
      .input(z.object({ personId: z.string(), body: z.string().trim().min(1).max(4000) }))
      .handler(async ({ context, input }) => {
        await assertPeople(context, [input.personId]);
        await context.notes.add({
          personId: input.personId,
          body: input.body,
          visibility: 'leaders',
        });
      }),
  },

  /* ---------- settings: tiers, D-Groups, heat ---------- */
  config: {
    saveSettings: api
      .can(A)
      .input(MinistryMapSettings)
      .handler(async ({ context, input }) => {
        const heat = [...input.heat].sort((a, b) => a.min - b.min);
        if (heat[0]?.min !== 0) throw new ORPCError('BAD_REQUEST', { message: 'The first heat step must start at 0' });
        return context.settings.set({ ...input, heat });
      }),
    saveTier: api
      .can(A)
      .input(TierInput)
      .handler(async ({ context, input }) => {
        await ensureTiers(context);
        return context.tx(async (tx) => {
          const dup = await tx
            .select({ id: tier.id })
            .from(tier)
            .where(and(eq(tier.communityId, context.communityId), eq(tier.name, input.name)));
          if (dup.some((d) => d.id !== input.id)) throw new ORPCError('CONFLICT', { message: 'A tier with that name already exists' });
          if (input.id) {
            const [r] = await tx
              .update(tier)
              .set({ name: input.name, description: input.description, holdsGroups: input.holdsGroups, overlooked: input.overlooked })
              .where(and(eq(tier.id, input.id), eq(tier.communityId, context.communityId)))
              .returning();
            if (!r) throw new ORPCError('NOT_FOUND', { message: 'Tier not found' });
            if (!input.holdsGroups) {
              await tx
                .update(placement)
                .set({ dgroupId: null })
                .where(and(eq(placement.tierId, r.id), eq(placement.communityId, context.communityId)));
            }
            return r.id;
          }
          const [m] = await tx
            .select({ n: sql<number>`coalesce(max(${tier.sort}), -1)` })
            .from(tier)
            .where(eq(tier.communityId, context.communityId));
          const [r] = await tx
            .insert(tier)
            .values({
              communityId: context.communityId,
              name: input.name,
              description: input.description,
              holdsGroups: input.holdsGroups,
              overlooked: input.overlooked,
              sort: (m?.n ?? -1) + 1,
            })
            .returning();
          return r!.id;
        });
      }),
    reorderTiers: api
      .can(A)
      .input(z.object({ ids: z.array(z.string()) }))
      .handler(async ({ context, input }) => {
        await context.tx(async (tx) => {
          for (const [i, tid] of input.ids.entries()) {
            await tx
              .update(tier)
              .set({ sort: i })
              .where(and(eq(tier.id, tid), eq(tier.communityId, context.communityId)));
          }
        });
      }),
    deleteTier: api
      .can(A)
      .input(id)
      .handler(async ({ context, input }) => {
        await context.tx(async (tx) => {
          const [n] = await tx.select({ n: count() }).from(placement).where(eq(placement.tierId, input.id));
          if ((n?.n ?? 0) > 0) throw new ORPCError('CONFLICT', { message: 'This tier still has people. Move them first.' });
          await tx.delete(tier).where(and(eq(tier.id, input.id), eq(tier.communityId, context.communityId)));
        });
      }),
    saveGroup: api
      .can(A)
      .input(DGroupInput)
      .handler(async ({ context, input }) => {
        if (input.leaderPersonId) await assertPeople(context, [input.leaderPersonId]);
        if (input.id) {
          const [cur] = await context.tx((tx) =>
            tx
              .select()
              .from(dgroup)
              .where(and(eq(dgroup.id, input.id as string), eq(dgroup.communityId, context.communityId))),
          );
          if (cur && cur.splitValue !== input.side) {
            const bad = await sideConflict(context, cur, input.side);
            if (bad) throw new ORPCError('CONFLICT', { message: bad });
          }
        }
        return context.tx(async (tx) => {
          if (input.id) {
            const [r] = await tx
              .update(dgroup)
              .set({ name: input.name, splitValue: input.side, leaderPersonId: input.leaderPersonId })
              .where(and(eq(dgroup.id, input.id), eq(dgroup.communityId, context.communityId)))
              .returning();
            if (!r) throw new ORPCError('NOT_FOUND', { message: 'D-Group not found' });
            return r.id;
          }
          const [m] = await tx
            .select({ n: sql<number>`coalesce(max(${dgroup.sort}), -1)` })
            .from(dgroup)
            .where(eq(dgroup.communityId, context.communityId));
          const [r] = await tx
            .insert(dgroup)
            .values({
              communityId: context.communityId,
              name: input.name,
              splitValue: input.side,
              leaderPersonId: input.leaderPersonId,
              sort: (m?.n ?? -1) + 1,
            })
            .returning();
          return r!.id;
        });
      }),
    /** Members move to Unassigned (placement.dgroup_id is set null by the database). */
    deleteGroup: api
      .can(A)
      .input(id)
      .handler(async ({ context, input }) => {
        await context.tx((tx) => tx.delete(dgroup).where(and(eq(dgroup.id, input.id), eq(dgroup.communityId, context.communityId))));
      }),
  },
};

export { asc };
