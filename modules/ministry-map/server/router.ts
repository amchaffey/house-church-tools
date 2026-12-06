import { ORPCError, api } from '@hct/kernel-sdk';
import { and, asc, desc, eq, inArray, sql } from '@hct/kernel-sdk/db';
import { count } from 'drizzle-orm';
import { z } from 'zod';
import {
  ConnectionInput,
  ConnectionRef,
  DGroupInput,
  DiscipleInput,
  MinistryMapSettings,
  PlacementApply,
  TierInput,
  pair,
} from '../shared/index.ts';
import {
  assertPeople,
  ensureTiers,
  getSettings,
  loadGroups,
  loadMap,
  loadTiers,
  normSplit,
  splitConflict,
  splitValueOf,
  toSession,
} from './data.ts';
import { connection, dgroup, discipleship, placement, session, tier } from './schema.ts';

const A = 'ministry-map.access';
const id = z.object({ id: z.string() });
const fmtDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export const router = {
  /* ---------- the map ---------- */
  map: {
    get: api
      .can(A)
      .input(z.object({ sessionId: z.string().nullish() }).default({}))
      .handler(async ({ context, input }) => {
        const data = await loadMap(context, input.sessionId);
        if (input.sessionId && !data.session) throw new ORPCError('NOT_FOUND', { message: 'Session not found' });
        return data;
      }),
  },

  /** Dashboard tile status. */
  status: api.can(A).handler(async ({ context }) => {
    return context.tx(async (tx) => {
      const [open] = await tx
        .select()
        .from(session)
        .where(and(eq(session.communityId, context.communityId), eq(session.status, 'open')));
      const [last] = await tx
        .select()
        .from(session)
        .where(and(eq(session.communityId, context.communityId), eq(session.status, 'closed')))
        .orderBy(desc(session.startedAt))
        .limit(1);
      return { open: open ? toSession(open) : null, last: last ? toSession(last) : null };
    });
  }),

  /* ---------- placements (idempotent: absolute state in, same state out) ---------- */
  placement: {
    apply: api
      .can(A)
      .input(PlacementApply)
      .handler(async ({ context, input }) => {
        const settings = await getSettings(context);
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
              if (g.splitValue !== splitValueOf(p, settings.split.field)) {
                throw new ORPCError('BAD_REQUEST', { message: `${g.name} is for ${settings.split.labels[g.splitValue] ?? g.splitValue}` });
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

  /* ---------- connections (a session's lines) ---------- */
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
          const [s] = await tx
            .select({ id: session.id })
            .from(session)
            .where(and(eq(session.id, input.sessionId), eq(session.communityId, context.communityId)));
          if (!s) throw new ORPCError('NOT_FOUND', { message: 'Session not found' });
          await tx
            .insert(connection)
            .values({
              communityId: context.communityId,
              sessionId: s.id,
              aId: a,
              bId: b,
              kind: input.kind,
              note: input.note ?? '',
              createdBy: context.user.personId,
            })
            .onConflictDoUpdate({ target: [connection.sessionId, connection.aId, connection.bId], set: { kind: input.kind } });
        });
      }),
    remove: api
      .can(A)
      .input(ConnectionRef)
      .handler(async ({ context, input }) => {
        const [a, b] = pair(input.a, input.b);
        await context.tx((tx) =>
          tx
            .delete(connection)
            .where(
              and(
                eq(connection.communityId, context.communityId),
                eq(connection.sessionId, input.sessionId),
                eq(connection.aId, a),
                eq(connection.bId, b),
              ),
            ),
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

  /* ---------- sessions ---------- */
  sessions: {
    list: api.can(A).handler(async ({ context }) => {
      return context.tx(async (tx) => {
        const rows = await tx
          .select({ s: session, n: count(connection.id) })
          .from(session)
          .leftJoin(connection, eq(connection.sessionId, session.id))
          .where(eq(session.communityId, context.communityId))
          .groupBy(session.id)
          .orderBy(desc(session.startedAt));
        return rows.map((r) => ({ ...toSession(r.s), connectionCount: r.n }));
      });
    }),
    start: api
      .can(A)
      .input(z.object({ name: z.string().trim().max(80).optional() }).default({}))
      .handler(async ({ context, input }) => {
        const name = input.name || `Session, ${fmtDay(context.now())}`;
        try {
          return await context.tx(async (tx) => {
            const [r] = await tx
              .insert(session)
              .values({
                communityId: context.communityId,
                name,
                startedAt: context.now(),
                status: 'open',
                startedBy: context.user.personId,
              })
              .returning();
            return toSession(r!);
          });
        } catch (e) {
          if (String((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === '23505') {
            throw new ORPCError('CONFLICT', { message: 'A session is already open. Close it before starting another.' });
          }
          throw e;
        }
      }),
    close: api
      .can(A)
      .input(id)
      .handler(async ({ context, input }) => {
        await context.tx((tx) =>
          tx
            .update(session)
            .set({ status: 'closed', closedAt: context.now() })
            .where(and(eq(session.id, input.id), eq(session.communityId, context.communityId), eq(session.status, 'open'))),
        );
      }),
    rename: api
      .can(A)
      .input(z.object({ id: z.string(), name: z.string().trim().min(1).max(80) }))
      .handler(async ({ context, input }) => {
        await context.tx((tx) =>
          tx
            .update(session)
            .set({ name: input.name })
            .where(and(eq(session.id, input.id), eq(session.communityId, context.communityId))),
        );
      }),
    delete: api
      .can(A)
      .input(z.object({ ids: z.array(z.string()).min(1).max(200) }))
      .handler(async ({ context, input }) => {
        await context.tx((tx) =>
          tx.delete(session).where(and(eq(session.communityId, context.communityId), inArray(session.id, input.ids))),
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
          gender: z.string().trim().max(40).nullable().default(null),
          tierId: z.string(),
          dgroupId: z.string().nullable().default(null),
        }),
      )
      .handler(async ({ context, input }) => {
        const settings = await getSettings(context);
        const gender = input.gender ? input.gender.toLowerCase() : null;
        const [tiers, allGroups] = await context.tx(
          async (tx) => [await loadTiers(tx, context.communityId), await loadGroups(tx, context.communityId)] as const,
        );
        const tierRow = tiers.find((t) => t.id === input.tierId);
        if (!tierRow) throw new ORPCError('BAD_REQUEST', { message: 'That tier no longer exists' });
        const dgroupId = tierRow.holdsGroups ? input.dgroupId : null;
        if (dgroupId) {
          const g = allGroups.find((x) => x.id === dgroupId);
          if (!g || g.splitValue !== normSplit(settings.split.field === 'gender' ? gender : null)) {
            throw new ORPCError('BAD_REQUEST', { message: 'That D-Group is for someone else. Pick another or leave it empty.' });
          }
        }
        const p = await context.directory.createPerson({
          firstName: input.firstName,
          lastName: input.lastName,
          gender,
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
      .input(z.object({ personId: z.string(), body: z.string().trim().min(1).max(4000), sessionId: z.string().nullish() }))
      .handler(async ({ context, input }) => {
        await assertPeople(context, [input.personId]);
        await context.notes.add({
          personId: input.personId,
          body: input.body,
          visibility: 'leaders',
          ...(input.sessionId ? { source: { type: 'ministrymap.session', id: input.sessionId } } : {}),
        });
      }),
  },

  /* ---------- settings: tiers, D-Groups, split, heat ---------- */
  config: {
    saveSettings: api
      .can(A)
      .input(MinistryMapSettings)
      .handler(async ({ context, input }) => {
        const heat = [...input.heat].sort((a, b) => a.min - b.min);
        if (heat[0]?.min !== 0) throw new ORPCError('BAD_REQUEST', { message: 'The first heat step must start at 0' });
        const current = await getSettings(context);
        if (input.split.field !== current.split.field) {
          const groups = await context.tx((tx) => loadGroups(tx, context.communityId));
          const bad = await splitConflict(context, input.split.field, groups);
          if (bad) throw new ORPCError('CONFLICT', { message: bad });
        }
        const labels = Object.fromEntries(
          Object.entries(input.split.labels)
            .map(([k, v]) => [k.trim().toLowerCase(), v.trim()])
            .filter(([k]) => k),
        );
        return context.settings.set({ ...input, heat, split: { ...input.split, labels } });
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
        const splitValue = input.splitValue.trim().toLowerCase();
        if (input.leaderPersonId) await assertPeople(context, [input.leaderPersonId]);
        if (input.id) {
          const [cur] = await context.tx((tx) =>
            tx
              .select()
              .from(dgroup)
              .where(and(eq(dgroup.id, input.id as string), eq(dgroup.communityId, context.communityId))),
          );
          if (cur && cur.splitValue !== splitValue) {
            const bad = await splitConflict(context, (await getSettings(context)).split.field, [
              { id: cur.id, name: cur.name, splitValue },
            ]);
            if (bad) throw new ORPCError('CONFLICT', { message: bad });
          }
        }
        return context.tx(async (tx) => {
          if (input.id) {
            const [r] = await tx
              .update(dgroup)
              .set({ name: input.name, splitValue, leaderPersonId: input.leaderPersonId })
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
              splitValue,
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
