import { type Ref, personRef, ref } from '@hct/contracts';
import { ORPCError, api } from '@hct/kernel-sdk';
import type { AuthedContext, ModuleContext } from '@hct/kernel-sdk';
import { and, asc, desc, eq, inArray } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import {
  DEFAULT_STAGES,
  FocusInput,
  ListInput,
  MoveInput,
  NoteInput,
  PersonInput,
  SearchInput,
  SquareSettings,
  StartInput,
  TrackIdInput,
} from '../shared/index.ts';
import { stageChange, track } from './schema.ts';

/* ---------------------------------------------------------------------------------------------
 * PRIVACY: every query is scoped to `maker_id = ctx.user.personId`. Nobody else (the disciple,
 * admins with `*`) can read, list or change a track. Other people's tracks answer NOT_FOUND.
 * ------------------------------------------------------------------------------------------- */

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Not found' });
const me = (ctx: AuthedContext) => ctx.user.personId;
const DAY = 86_400_000;

type Track = typeof track.$inferSelect;

/** Labels for each track's skill: a resolved Ref (maybe removed) or the free text. */
export async function resolveSkills(ctx: ModuleContext, rows: Track[]) {
  const refs = rows.map((r) => r.skillRef).filter((r): r is Ref => !!r);
  const resolved = refs.length ? await ctx.capabilities.callAll('refs.resolve', { refs }) : [];
  const out = new Map<string, { label: string; href?: string; removed: boolean }>();
  for (const r of rows) {
    if (!r.skillRef) {
      out.set(r.id, { label: r.skillText ?? 'Skill', removed: false });
      continue;
    }
    const hit = resolved.find((x) => x.ref.type === r.skillRef!.type && x.ref.id === r.skillRef!.id);
    if (hit) out.set(r.id, { label: stripPerson(hit.label), href: hit.href, removed: !!hit.deleted });
    else out.set(r.id, { label: stripPerson(r.skillLabel ?? 'Removed skill'), removed: true });
  }
  return out;
}

/** Pipeline labels read "Three Circles · Sam Lee"; the track already names the disciple. */
const stripPerson = (label: string) => label.split(' · ')[0] ?? label;

async function ownTrack(ctx: AuthedContext, id: string) {
  const [row] = await ctx.tx((tx) =>
    tx
      .select()
      .from(track)
      .where(and(eq(track.id, id), eq(track.makerId, me(ctx)))),
  );
  if (!row) throw notFound();
  return row;
}

const daysIn = (ctx: ModuleContext, since: Date) => Math.max(0, Math.floor((ctx.now().getTime() - since.getTime()) / DAY));

async function names(ctx: ModuleContext, ids: string[]) {
  const people = ids.length ? await ctx.directory.getPeople([...new Set(ids)]) : [];
  return new Map(people.map((p) => [p.id, ctx.directory.displayName(p)]));
}

export const router = {
  settings: api.can('square.access').handler(async ({ context }) => {
    const s = await context.settings.get<z.infer<typeof SquareSettings>>();
    return s.stages ?? DEFAULT_STAGES;
  }),
  settingsSet: api
    .can('square.settings.manage')
    .input(z.object({ stages: z.array(z.unknown()).length(4) }))
    .handler(async ({ context, input }) => {
      const parsed = SquareSettings.safeParse({ stages: input.stages });
      if (!parsed.success)
        throw new ORPCError('BAD_REQUEST', { message: 'Every stage needs a name, descriptors, a posture word and guidance' });
      await context.settings.set(parsed.data);
      return parsed.data.stages;
    }),

  list: api
    .can('square.access')
    .input(ListInput)
    .handler(async ({ context, input }) => {
      const statuses = input.includeLaunched ? (['active', 'launched'] as const) : (['active'] as const);
      const rows = await context.tx((tx) =>
        tx
          .select()
          .from(track)
          .where(and(eq(track.makerId, me(context)), inArray(track.status, [...statuses])))
          .orderBy(asc(track.stageSince)),
      );
      const [who, skills] = await Promise.all([
        names(
          context,
          rows.map((r) => r.discipleId),
        ),
        resolveSkills(context, rows),
      ]);
      return rows.map((r) => ({
        id: r.id,
        discipleId: r.discipleId,
        disciple: who.get(r.discipleId) ?? 'Someone',
        skill: skills.get(r.id)!,
        stage: r.stage,
        status: r.status,
        daysInStage: daysIn(context, r.stageSince),
      }));
    }),

  get: api
    .can('square.access')
    .input(TrackIdInput)
    .handler(async ({ context, input }) => {
      const t = await ownTrack(context, input.id);
      const [changes, who, skills, notes] = await Promise.all([
        context.tx((tx) => tx.select().from(stageChange).where(eq(stageChange.trackId, t.id)).orderBy(desc(stageChange.at))),
        names(context, [t.discipleId]),
        resolveSkills(context, [t]),
        context.notes.listFor(t.discipleId),
      ]);
      return {
        id: t.id,
        discipleId: t.discipleId,
        disciple: who.get(t.discipleId) ?? 'Someone',
        skill: skills.get(t.id)!,
        skillRef: t.skillRef,
        stage: t.stage,
        status: t.status,
        startedAt: t.startedAt,
        stageSince: t.stageSince,
        daysInStage: daysIn(context, t.stageSince),
        changes,
        notes: notes
          .filter((n) => n.source?.type === 'square.track' && n.source.id === t.id && n.authorId === me(context))
          .map((n) => ({ id: n.id, body: n.body, at: n.createdAt })),
      };
    }),

  start: api
    .can('square.access')
    .input(StartInput)
    .handler(async ({ context, input }) => {
      if (input.discipleId === me(context)) throw new ORPCError('BAD_REQUEST', { message: 'Choose someone you disciple' });
      const p = await context.directory.getPerson(input.discipleId);
      if (!p || p.archivedAt) throw notFound();
      let skillLabel = input.skillLabel || null;
      if (input.skillRef) {
        // The Ref must resolve for THIS caller (so it is theirs) and be about this disciple.
        const hits = await context.capabilities.callAll('refs.resolve', { refs: [input.skillRef] });
        const hit = hits.find((h) => h.ref.type === input.skillRef!.type && h.ref.id === input.skillRef!.id);
        if (!hit || !hit.href?.includes(input.discipleId)) {
          throw new ORPCError('BAD_REQUEST', { message: 'That skill is not one of your focuses for this person' });
        }
        skillLabel = stripPerson(hit.label);
      }
      return context.tx(async (tx) => {
        const now = context.now();
        const [t] = await tx
          .insert(track)
          .values({
            communityId: context.communityId,
            discipleId: input.discipleId,
            makerId: me(context),
            skillRef: input.skillRef ?? null,
            skillText: input.skillText ?? null,
            skillLabel,
            stage: input.stage,
            startedAt: now,
            stageSince: now,
          })
          .onConflictDoNothing()
          .returning();
        if (!t) {
          const existing = await tx
            .select()
            .from(track)
            .where(and(eq(track.makerId, me(context)), eq(track.discipleId, input.discipleId), eq(track.status, 'active')));
          const dup = existing.find((r) => r.skillRef?.type === input.skillRef?.type && r.skillRef?.id === input.skillRef?.id);
          if (!dup) throw new ORPCError('CONFLICT', { message: 'Could not start this track. Try again.' });
          return { id: dup.id, existing: true };
        }
        await tx.insert(stageChange).values({
          communityId: context.communityId,
          trackId: t.id,
          fromStage: null,
          toStage: input.stage,
          at: now,
          by: me(context),
          note: null,
        });
        return { id: t.id, existing: false };
      });
    }),

  move: api
    .can('square.access')
    .input(MoveInput)
    .handler(async ({ context, input }) => {
      const first = await ownTrack(context, input.id);
      const skills = await resolveSkills(context, [first]);
      const now = context.now();
      return context.tx(async (tx) => {
        const [t] = await tx
          .select()
          .from(track)
          .where(and(eq(track.id, input.id), eq(track.makerId, me(context))));
        if (!t) throw notFound();
        if (t.status !== 'active') throw new ORPCError('BAD_REQUEST', { message: 'This track is closed' });
        if (input.fromStage !== undefined && input.fromStage !== t.stage) {
          throw new ORPCError('CONFLICT', { message: 'This track just changed. Reload and try again.' });
        }
        const next = input.direction === 'advance' ? t.stage + 1 : t.stage - 1;
        if (next < 1) throw new ORPCError('BAD_REQUEST', { message: 'This track is already at stage D1' });
        const launching = next > 4;
        if (launching && !input.launched) throw new ORPCError('BAD_REQUEST', { message: 'Confirm that the disciple has launched' });
        const to = launching ? 4 : next;
        // Compare-and-set on the stage we read: a concurrent move makes this match no row.
        const updated = await tx
          .update(track)
          .set(launching ? { status: 'launched' as const } : { stage: to, stageSince: now })
          .where(and(eq(track.id, t.id), eq(track.makerId, me(context)), eq(track.status, 'active'), eq(track.stage, t.stage)))
          .returning({ id: track.id });
        if (!updated.length) throw new ORPCError('CONFLICT', { message: 'This track just changed. Reload and try again.' });
        await tx.insert(stageChange).values({
          communityId: context.communityId,
          trackId: t.id,
          fromStage: t.stage,
          toStage: to,
          at: now,
          by: me(context),
          note: launching ? (input.note ? `Launched. ${input.note}` : 'Launched') : input.note || null,
        });
        if (launching) {
          await context.events.publish(
            tx,
            'square.launched',
            {
              track: ref('square.track', t.id),
              maker: personRef(me(context)),
              disciple: personRef(t.discipleId),
              skill: t.skillRef ?? null,
              skillLabel: skills.get(t.id)?.label ?? '',
            },
            personRef(me(context)),
          );
        }
        return { stage: to, status: launching ? ('launched' as const) : ('active' as const) };
      });
    }),

  close: api
    .can('square.access')
    .input(TrackIdInput)
    .handler(async ({ context, input }) => {
      const t = await ownTrack(context, input.id);
      if (t.status === 'active') await context.tx((tx) => tx.update(track).set({ status: 'closed' }).where(eq(track.id, t.id)));
    }),

  noteAdd: api
    .can('square.access')
    .input(NoteInput)
    .handler(async ({ context, input }) => {
      const t = await ownTrack(context, input.id);
      // Kernel note, private (author only), sourced to the track.
      await context.notes.add({ personId: t.discipleId, body: input.body, visibility: 'private', source: ref('square.track', t.id) });
    }),

  /** People the caller can start a track for: Ministry Map disciples first. */
  disciples: api.can('square.access').handler(async ({ context }) => {
    // Ministry Map disciples first, then the people the caller added by hand in Pipeline (deduped).
    const mapped = (await context.capabilities.call('relations.disciplesOf', { makerPersonId: me(context) })) ?? [];
    const byHand = await context.capabilities.callAll('relations.handAdded', { makerPersonId: me(context) });
    const ids = [...new Set([...mapped, ...byHand].map((d) => d.person.id))].filter((id) => id !== me(context));
    const who = await names(context, ids);
    return ids.map((id) => ({ id, name: who.get(id) ?? 'Someone' }));
  }),
  search: api
    .can('square.access')
    .input(SearchInput)
    .handler(async ({ context, input }) => {
      if (input.q.length < 2) return [];
      const found = await context.directory.searchPeople(input.q, 8);
      return found.filter((p) => p.id !== me(context)).map((p) => ({ id: p.id, name: context.directory.displayName(p) }));
    }),
  /** Name of one person (for dialogs opened with a person already chosen). */
  person: api
    .can('square.access')
    .input(PersonInput)
    .handler(async ({ context, input }) => {
      const p = await context.directory.getPerson(input.personId);
      if (!p) throw notFound();
      return { id: p.id, name: context.directory.displayName(p) };
    }),
  /** The caller's latest track for a Pipeline focus, whatever its status. */
  focusTrack: api
    .can('square.access')
    .input(FocusInput)
    .handler(async ({ context, input }) => {
      const rows = await context.tx((tx) =>
        tx
          .select()
          .from(track)
          .where(eq(track.makerId, me(context)))
          .orderBy(desc(track.startedAt)),
      );
      const t = rows.find((r) => r.skillRef?.type === 'pipeline.focus' && r.skillRef.id === input.focusId);
      return t ? { id: t.id, stage: t.stage, status: t.status } : null;
    }),
};
