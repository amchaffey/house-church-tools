import { ORPCError, api } from '@hct/kernel-sdk';
import type { AuthedContext, Db } from '@hct/kernel-sdk';
import { and, asc, desc, eq, inArray, isNull, sql } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import {
  ArchiveInput,
  ColumnAdd,
  ColumnUpdate,
  FocusAddInput,
  FocusIdInput,
  FocusNoteInput,
  LevelAdd,
  LevelRename,
  MoveInput,
  OptionAdd,
  OptionUpdate,
  PersonInput,
  RoleSetInput,
  between,
} from '../shared/index.ts';
import { column, discipleship, focus, focusNote, level, option, roleState } from './schema.ts';
import { ensureTemplate } from './template.ts';

/* ---------------------------------------------------------------------------------------------
 * PRIVACY: every query below that touches discipleship / role_state / focus / focus_note is scoped
 * to `maker_id = ctx.user.personId`. No permission (not even `*`) widens that. Rows that are not
 * the caller's answer NOT_FOUND, never FORBIDDEN, so their existence is not revealed.
 * ------------------------------------------------------------------------------------------- */

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Not found' });
const me = (ctx: AuthedContext) => ctx.user.personId;

type Via = 'dgroup' | 'map' | 'hand';

/** Connections the maker has: Ministry Map (if present) plus the maker's own hand-adds. Hidden ones left out unless asked. */
async function connections(ctx: AuthedContext, tx: Db, opts: { includeHidden?: boolean } = {}) {
  const maker = me(ctx);
  const rows = await tx.select().from(discipleship).where(eq(discipleship.makerId, maker));
  const byPerson = new Map(rows.map((r) => [r.discipleId, r]));
  const provided = (await ctx.capabilities.call('relations.disciplesOf', { makerPersonId: maker })) ?? [];
  const out = new Map<string, { via: Via }>();
  for (const d of provided) {
    const row = byPerson.get(d.person.id);
    if (row?.hiddenAt && !opts.includeHidden) continue;
    out.set(d.person.id, { via: d.via });
  }
  for (const r of rows) {
    if (!r.addedByHand || out.has(r.discipleId)) continue;
    if (r.hiddenAt && !opts.includeHidden) continue;
    out.set(r.discipleId, { via: 'hand' });
  }
  return { connections: out, rows: byPerson };
}

async function getOrCreateDiscipleship(
  ctx: AuthedContext,
  tx: Db,
  discipleId: string,
  patch: Partial<typeof discipleship.$inferInsert> = {},
) {
  const maker = me(ctx);
  if (discipleId === maker) throw new ORPCError('BAD_REQUEST', { message: 'You cannot add yourself' });
  const person = await ctx.directory.getPerson(discipleId);
  if (!person || person.archivedAt) throw notFound();
  const [row] = await tx
    .insert(discipleship)
    .values({ communityId: ctx.communityId, makerId: maker, discipleId, ...patch })
    .onConflictDoUpdate({
      target: [discipleship.makerId, discipleship.discipleId],
      set: Object.keys(patch).length ? patch : { makerId: maker },
    })
    .returning();
  return row!;
}

/** The caller's discipleship with this person, or NOT_FOUND. A map connection counts even before a row exists. */
async function accessibleDiscipleship(ctx: AuthedContext, tx: Db, discipleId: string) {
  const [row] = await tx
    .select()
    .from(discipleship)
    .where(and(eq(discipleship.makerId, me(ctx)), eq(discipleship.discipleId, discipleId)));
  const person = await ctx.directory.getPerson(discipleId);
  if (!person || person.archivedAt) throw notFound();
  if (row) return row;
  const { connections: c } = await connections(ctx, tx);
  if (!c.has(discipleId)) throw notFound();
  return getOrCreateDiscipleship(ctx, tx, discipleId);
}

async function ownFocus(ctx: AuthedContext, tx: Db, focusId: string) {
  const [row] = await tx
    .select({ focus, discipleId: discipleship.discipleId })
    .from(focus)
    .innerJoin(discipleship, eq(discipleship.id, focus.discipleshipId))
    .where(and(eq(focus.id, focusId), eq(discipleship.makerId, me(ctx))));
  if (!row) throw notFound();
  return row;
}

const personName = async (ctx: AuthedContext, id: string) => {
  const p = await ctx.directory.getPerson(id);
  return p ? ctx.directory.displayName(p) : 'Someone';
};

/* ---------------- ordering helper (template editor) ---------------- */

/** Move one row among its NON-archived siblings. */
async function move<T extends { id: string; position: string; archivedAt: Date | null }>(
  rows: T[],
  id: string,
  direction: 'up' | 'down',
  save: (id: string, position: string) => Promise<unknown>,
) {
  const sorted = rows.filter((r) => !r.archivedAt || r.id === id).sort((a, b) => (a.position < b.position ? -1 : 1));
  const i = sorted.findIndex((r) => r.id === id);
  if (i < 0) throw notFound();
  if (direction === 'up' && i > 0) {
    await save(id, between(sorted[i - 2]?.position ?? null, sorted[i - 1]!.position));
  } else if (direction === 'down' && i < sorted.length - 1) {
    await save(id, between(sorted[i + 1]!.position, sorted[i + 2]?.position ?? null));
  }
}

const lastPosition = (rows: { position: string }[]) =>
  rows
    .map((r) => r.position)
    .sort()
    .at(-1) ?? null;

/** The community's pipeline row (created with the seed on first use). Every template query filters by it. */
const tpl = (ctx: AuthedContext, tx: Db) => ensureTemplate(tx, ctx.communityId);

const patchOf = (patch: Record<string, unknown>) => Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));

export const router = {
  /* ============================ template (shared by the house church) ============================ */

  template: api.can('pipeline.access').handler(async ({ context }) => {
    return context.tx(async (tx) => {
      const p = await tpl(context, tx);
      const [levels, columns] = await Promise.all([
        tx
          .select()
          .from(level)
          .where(and(eq(level.pipelineId, p.id), eq(level.communityId, context.communityId)))
          .orderBy(asc(level.position)),
        tx
          .select()
          .from(column)
          .where(and(eq(column.pipelineId, p.id), eq(column.communityId, context.communityId)))
          .orderBy(asc(column.position)),
      ]);
      const options = levels.length
        ? await tx
            .select()
            .from(option)
            .where(
              and(
                inArray(
                  option.levelId,
                  levels.map((l) => l.id),
                ),
                eq(option.communityId, context.communityId),
              ),
            )
            .orderBy(asc(option.position))
        : [];
      return { name: p.name, levels, columns, options };
    });
  }),

  levelAdd: api
    .can('pipeline.template.manage')
    .input(LevelAdd)
    .handler(async ({ context, input }) =>
      context.tx(async (tx) => {
        const p = await tpl(context, tx);
        const rows = await tx.select().from(level).where(eq(level.pipelineId, p.id));
        const [r] = await tx
          .insert(level)
          .values({ communityId: context.communityId, pipelineId: p.id, name: input.name, position: between(lastPosition(rows), null) })
          .returning();
        return r!;
      }),
    ),
  levelRename: api
    .can('pipeline.template.manage')
    .input(LevelRename)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const p = await tpl(context, tx);
        await tx
          .update(level)
          .set({ name: input.name })
          .where(and(eq(level.id, input.id), eq(level.pipelineId, p.id)));
      });
    }),
  levelMove: api
    .can('pipeline.template.manage')
    .input(MoveInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const p = await tpl(context, tx);
        const rows = await tx.select().from(level).where(eq(level.pipelineId, p.id));
        await move(rows, input.id, input.direction, (id, position) => tx.update(level).set({ position }).where(eq(level.id, id)));
      });
    }),
  levelArchive: api
    .can('pipeline.template.manage')
    .input(ArchiveInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const p = await tpl(context, tx);
        await tx
          .update(level)
          .set({ archivedAt: input.archived ? context.now() : null })
          .where(and(eq(level.id, input.id), eq(level.pipelineId, p.id)));
      });
    }),

  columnAdd: api
    .can('pipeline.template.manage')
    .input(ColumnAdd)
    .handler(async ({ context, input }) =>
      context.tx(async (tx) => {
        const p = await tpl(context, tx);
        const rows = await tx.select().from(column).where(eq(column.pipelineId, p.id));
        const [r] = await tx
          .insert(column)
          .values({
            communityId: context.communityId,
            pipelineId: p.id,
            name: input.name,
            kind: input.kind,
            position: between(lastPosition(rows), null),
          })
          .returning();
        return r!;
      }),
    ),
  columnUpdate: api
    .can('pipeline.template.manage')
    .input(ColumnUpdate)
    .handler(async ({ context, input }) => {
      const { id, ...patch } = input;
      const set = patchOf(patch);
      await context.tx(async (tx) => {
        const p = await tpl(context, tx);
        const [c] = await tx
          .select()
          .from(column)
          .where(and(eq(column.id, id), eq(column.pipelineId, p.id)));
        if (!c) throw notFound();
        if (set.kind && set.kind !== c.kind) {
          const ids = (await tx.select({ id: option.id }).from(option).where(eq(option.columnId, id))).map((o) => o.id);
          const used = ids.length
            ? (await tx.select({ n: sql<number>`count(*)::int` }).from(focus).where(inArray(focus.optionId, ids)))[0]!.n +
              (await tx.select({ n: sql<number>`count(*)::int` }).from(roleState).where(inArray(roleState.optionId, ids)))[0]!.n
            : 0;
          if (used > 0) {
            throw new ORPCError('BAD_REQUEST', {
              message:
                'This column already has focuses or roles recorded, so it cannot change between Role and Growth. Add a new column instead.',
            });
          }
        }
        if (set.kind === 'role') set.offersSquare = false;
        if (Object.keys(set).length) await tx.update(column).set(set).where(eq(column.id, id));
      });
    }),
  columnMove: api
    .can('pipeline.template.manage')
    .input(MoveInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const p = await tpl(context, tx);
        const rows = await tx.select().from(column).where(eq(column.pipelineId, p.id));
        await move(rows, input.id, input.direction, (id, position) => tx.update(column).set({ position }).where(eq(column.id, id)));
      });
    }),
  columnArchive: api
    .can('pipeline.template.manage')
    .input(ArchiveInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const p = await tpl(context, tx);
        await tx
          .update(column)
          .set({ archivedAt: input.archived ? context.now() : null })
          .where(and(eq(column.id, input.id), eq(column.pipelineId, p.id)));
      });
    }),

  optionAdd: api
    .can('pipeline.template.manage')
    .input(OptionAdd)
    .handler(async ({ context, input }) =>
      context.tx(async (tx) => {
        const p = await tpl(context, tx);
        const [l] = await tx
          .select()
          .from(level)
          .where(and(eq(level.id, input.levelId), eq(level.pipelineId, p.id)));
        const [c] = await tx
          .select()
          .from(column)
          .where(and(eq(column.id, input.columnId), eq(column.pipelineId, p.id)));
        if (!l || !c) throw notFound();
        if (l.archivedAt || c.archivedAt) throw new ORPCError('BAD_REQUEST', { message: 'That level or column is archived' });
        const rows = await tx
          .select()
          .from(option)
          .where(and(eq(option.levelId, l.id), eq(option.columnId, c.id)));
        const [r] = await tx
          .insert(option)
          .values({
            communityId: context.communityId,
            levelId: l.id,
            columnId: c.id,
            label: input.label,
            help: input.help || null,
            position: between(lastPosition(rows), null),
          })
          .returning();
        return r!;
      }),
    ),
  optionUpdate: api
    .can('pipeline.template.manage')
    .input(OptionUpdate)
    .handler(async ({ context, input }) => {
      const { id, ...patch } = input;
      const set = patchOf(patch);
      if (!Object.keys(set).length) return;
      await context.tx(async (tx) => {
        await tpl(context, tx);
        await tx
          .update(option)
          .set(set)
          .where(and(eq(option.id, id), eq(option.communityId, context.communityId)));
      });
    }),
  optionMove: api
    .can('pipeline.template.manage')
    .input(MoveInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        await tpl(context, tx);
        const [o] = await tx
          .select()
          .from(option)
          .where(and(eq(option.id, input.id), eq(option.communityId, context.communityId)));
        if (!o) throw notFound();
        const rows = await tx
          .select()
          .from(option)
          .where(and(eq(option.levelId, o.levelId), eq(option.columnId, o.columnId), eq(option.communityId, context.communityId)));
        await move(rows, input.id, input.direction, (id, position) => tx.update(option).set({ position }).where(eq(option.id, id)));
      });
    }),
  optionArchive: api
    .can('pipeline.template.manage')
    .input(ArchiveInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        await tpl(context, tx);
        await tx
          .update(option)
          .set({ archivedAt: input.archived ? context.now() : null })
          .where(and(eq(option.id, input.id), eq(option.communityId, context.communityId)));
      });
    }),

  /* ============================ my disciples (private to the maker) ============================ */

  /** `hidden: true` lists only the disciples you hid (to restore them). */
  disciples: api
    .can('pipeline.access')
    .input(z.object({ hidden: z.boolean().default(false) }).optional())
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        await ensureTemplate(tx, context.communityId);
        const wantHidden = input?.hidden ?? false;
        const { connections: conns, rows } = await connections(context, tx, { includeHidden: wantHidden });
        for (const id of [...conns.keys()]) if (wantHidden && !rows.get(id)?.hiddenAt) conns.delete(id);
        const ids = [...conns.keys()];
        const people = ids.length ? await context.directory.getPeople(ids) : [];
        const live = people.filter((p) => !p.archivedAt);
        const dIds = live.map((p) => rows.get(p.id)?.id).filter((x): x is string => !!x);
        const roles = dIds.length
          ? await tx
              .select({ d: roleState.discipleshipId, label: option.label })
              .from(roleState)
              .innerJoin(option, eq(option.id, roleState.optionId))
              .where(and(inArray(roleState.discipleshipId, dIds), eq(roleState.active, true)))
          : [];
        const focuses = dIds.length
          ? await tx
              .select({ d: focus.discipleshipId, n: sql<number>`count(*)::int` })
              .from(focus)
              .where(and(inArray(focus.discipleshipId, dIds), isNull(focus.removedAt)))
              .groupBy(focus.discipleshipId)
          : [];
        const notes = dIds.length
          ? await tx
              .select({ d: focus.discipleshipId, at: sql<Date>`max(${focusNote.at})` })
              .from(focusNote)
              .innerJoin(focus, eq(focus.id, focusNote.focusId))
              .where(inArray(focus.discipleshipId, dIds))
              .groupBy(focus.discipleshipId)
          : [];
        return live
          .map((p) => {
            const row = rows.get(p.id);
            return {
              person: { id: p.id, name: context.directory.displayName(p) },
              via: conns.get(p.id)!.via,
              roles: row ? roles.filter((r) => r.d === row.id).map((r) => r.label) : [],
              focusCount: row ? (focuses.find((f) => f.d === row.id)?.n ?? 0) : 0,
              lastNoteAt: row ? (notes.find((n) => n.d === row.id)?.at ?? null) : null,
              canRemove: conns.get(p.id)!.via === 'hand',
              hidden: !!row?.hiddenAt,
            };
          })
          .sort((a, b) => a.person.name.localeCompare(b.person.name));
      });
    }),

  discipleAdd: api
    .can('pipeline.access')
    .input(PersonInput)
    .handler(async ({ context, input }) => {
      await context.tx((tx) => getOrCreateDiscipleship(context, tx, input.personId, { addedByHand: true, hiddenAt: null }));
    }),
  /** Hide a Ministry Map disciple from this list (the connection itself is not touched). */
  discipleHide: api
    .can('pipeline.access')
    .input(PersonInput)
    .handler(async ({ context, input }) => {
      await context.tx((tx) => getOrCreateDiscipleship(context, tx, input.personId, { hiddenAt: context.now() }));
    }),
  discipleRestore: api
    .can('pipeline.access')
    .input(PersonInput)
    .handler(async ({ context, input }) => {
      await context.tx((tx) =>
        tx
          .update(discipleship)
          .set({ hiddenAt: null })
          .where(and(eq(discipleship.makerId, me(context)), eq(discipleship.discipleId, input.personId))),
      );
    }),
  /** Remove a hand-added disciple from the list. Notes stay if you add them again. */
  discipleRemove: api
    .can('pipeline.access')
    .input(PersonInput)
    .handler(async ({ context, input }) => {
      await context.tx((tx) =>
        tx
          .update(discipleship)
          .set({ addedByHand: false })
          .where(and(eq(discipleship.makerId, me(context)), eq(discipleship.discipleId, input.personId))),
      );
    }),

  grid: api
    .can('pipeline.access')
    .input(PersonInput)
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        const row = await accessibleDiscipleship(context, tx, input.personId);
        const { connections: c } = await connections(context, tx, { includeHidden: true });
        const roles = await tx.select().from(roleState).where(eq(roleState.discipleshipId, row.id));
        const focuses = await tx
          .select({
            id: focus.id,
            optionId: focus.optionId,
            addedAt: focus.addedAt,
            noteCount: sql<number>`(select count(*)::int from ${focusNote} where ${focusNote.focusId} = ${focus.id})`,
            lastNoteAt: sql<Date | null>`(select max(${focusNote.at}) from ${focusNote} where ${focusNote.focusId} = ${focus.id})`,
          })
          .from(focus)
          .where(and(eq(focus.discipleshipId, row.id), isNull(focus.removedAt)))
          .orderBy(asc(focus.addedAt));
        return {
          person: { id: input.personId, name: await personName(context, input.personId) },
          via: c.get(input.personId)?.via ?? ('hand' as Via),
          roles: roles.map((r) => ({ optionId: r.optionId, active: r.active, changedAt: r.changedAt })),
          focuses,
        };
      });
    }),

  roleSet: api
    .can('pipeline.access')
    .input(RoleSetInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const [o] = await tx
          .select({ kind: column.kind })
          .from(option)
          .innerJoin(column, eq(column.id, option.columnId))
          .where(eq(option.id, input.optionId));
        if (!o || o.kind !== 'role') throw new ORPCError('BAD_REQUEST', { message: 'Not a role option' });
        const d = await accessibleDiscipleship(context, tx, input.personId);
        await tx
          .insert(roleState)
          .values({
            communityId: context.communityId,
            discipleshipId: d.id,
            optionId: input.optionId,
            active: input.active,
            changedAt: context.now(),
          })
          .onConflictDoUpdate({
            target: [roleState.discipleshipId, roleState.optionId],
            set: { active: input.active, changedAt: context.now() },
          });
      });
    }),

  focusAdd: api
    .can('pipeline.access')
    .input(FocusAddInput)
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        const [o] = await tx
          .select({ label: option.label, archivedAt: option.archivedAt, kind: column.kind, offersSquare: column.offersSquare })
          .from(option)
          .innerJoin(column, eq(column.id, option.columnId))
          .where(eq(option.id, input.optionId));
        if (!o || o.kind !== 'growth' || o.archivedAt) throw new ORPCError('BAD_REQUEST', { message: 'Pick an option from a growth box' });
        const d = await accessibleDiscipleship(context, tx, input.personId);
        const inserted = await tx
          .insert(focus)
          .values({ communityId: context.communityId, discipleshipId: d.id, optionId: input.optionId, addedAt: context.now() })
          .onConflictDoNothing()
          .returning();
        const f =
          inserted[0] ??
          (
            await tx
              .select()
              .from(focus)
              .where(and(eq(focus.discipleshipId, d.id), eq(focus.optionId, input.optionId), isNull(focus.removedAt)))
          )[0]!;
        const name = await personName(context, input.personId);
        return {
          focusId: f.id,
          label: `${o.label} · ${name}`,
          optionLabel: o.label,
          offersSquare: o.offersSquare,
          created: inserted.length > 0,
        };
      });
    }),

  /** Archives the focus; its notes stay. */
  focusRemove: api
    .can('pipeline.access')
    .input(FocusIdInput)
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        await ownFocus(context, tx, input.focusId);
        await tx.update(focus).set({ removedAt: context.now() }).where(eq(focus.id, input.focusId));
      });
    }),

  focusGet: api
    .can('pipeline.access')
    .input(FocusIdInput)
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        const { focus: f, discipleId } = await ownFocus(context, tx, input.focusId);
        const [o] = await tx
          .select({ label: option.label, help: option.help, offersSquare: column.offersSquare })
          .from(option)
          .innerJoin(column, eq(column.id, option.columnId))
          .where(eq(option.id, f.optionId));
        const notes = await tx.select().from(focusNote).where(eq(focusNote.focusId, f.id)).orderBy(desc(focusNote.at));
        return {
          id: f.id,
          person: { id: discipleId, name: await personName(context, discipleId) },
          label: o?.label ?? 'Focus',
          help: o?.help ?? null,
          offersSquare: o?.offersSquare ?? false,
          addedAt: f.addedAt,
          removedAt: f.removedAt,
          notes,
        };
      });
    }),

  noteAdd: api
    .can('pipeline.access')
    .input(FocusNoteInput)
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        await ownFocus(context, tx, input.focusId);
        const [n] = await tx
          .insert(focusNote)
          .values({
            communityId: context.communityId,
            focusId: input.focusId,
            at: context.now(),
            body: input.body,
            milestone: input.milestone,
          })
          .returning();
        return n!;
      });
    }),

  /** Person picker for "Add disciple". */
  search: api
    .can('pipeline.access')
    .input(z.object({ q: z.string().trim().max(80) }))
    .handler(async ({ context, input }) => {
      if (input.q.length < 2) return [];
      const found = await context.directory.searchPeople(input.q, 8);
      return found.filter((p) => p.id !== me(context)).map((p) => ({ id: p.id, name: context.directory.displayName(p) }));
    }),

  /** For person.actions: is this person already on my list? */
  isMine: api
    .can('pipeline.access')
    .input(PersonInput)
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        const { connections: c } = await connections(context, tx);
        return c.has(input.personId);
      });
    }),
};
