import { type EventEnvelope, eventContracts, ref } from '@hct/contracts';
import { defineModule } from '@hct/kernel-sdk';
import { and, eq, inArray, isNull } from '@hct/kernel-sdk/db';
import { PipelineSettings } from '../shared/index.ts';
import { router } from './router.ts';
import { discipleship, focus, focusNote, option, roleState } from './schema.ts';
import * as tables from './schema.ts';

export default defineModule({
  id: 'pipeline',
  permissions: {
    'pipeline.access': { label: 'Use the Leadership Pipeline for your own disciples' },
    'pipeline.template.manage': { label: 'Edit the Pipeline levels, columns and options' },
  },
  db: tables,
  defaultGrants: { everyone: ['pipeline.access'] },
  provides: {
    /**
     * PRIVACY: the section exists only for the maker. Anyone else (the disciple, admins with `*`,
     * the developer) gets nothing: `viewerId` must be the maker and the rows are filtered by it.
     */
    'profile.summary': async ({ personId, viewerId, context }, ctx) => {
      if (!viewerId || viewerId === personId) return [];
      if (ctx.user && ctx.user.personId !== viewerId) return [];
      const target = await ctx.directory.getPerson(personId);
      if (!target || target.archivedAt) return [];
      return ctx.tx(async (tx) => {
        const [d] = await tx
          .select()
          .from(discipleship)
          .where(and(eq(discipleship.makerId, viewerId), eq(discipleship.discipleId, personId)));
        if (!d) return [];
        const roles = await tx
          .select({ label: option.label, changedAt: roleState.changedAt })
          .from(roleState)
          .innerJoin(option, eq(option.id, roleState.optionId))
          .where(and(eq(roleState.discipleshipId, d.id), eq(roleState.active, true)));
        const focuses = await tx
          .select({ id: focus.id, label: option.label, addedAt: focus.addedAt })
          .from(focus)
          .innerJoin(option, eq(option.id, focus.optionId))
          .where(and(eq(focus.discipleshipId, d.id), isNull(focus.removedAt)));
        if (!roles.length && !focuses.length) return [];
        return [
          {
            module: 'pipeline',
            title: 'Leadership Pipeline',
            sensitive: true,
            items: [
              ...roles.map((r) => ({ label: 'Role', text: r.label, at: r.changedAt })),
              ...focuses.map((f) => ({
                label: 'Growing in',
                text: f.label,
                at: f.addedAt,
                href: `/pipeline/people/${personId}?focus=${f.id}`,
                ref: ref('pipeline.focus', f.id),
              })),
            ],
          },
        ];
      });
    },

    /** People this maker added by hand. Only answers the maker themselves (used by Square's picker). */
    'relations.handAdded': async ({ makerPersonId }, ctx) => {
      if (!ctx.user || ctx.user.personId !== makerPersonId) return [];
      const rows = await ctx.tx((tx) =>
        tx
          .select({ id: discipleship.discipleId })
          .from(discipleship)
          .where(and(eq(discipleship.makerId, makerPersonId), eq(discipleship.addedByHand, true), isNull(discipleship.hiddenAt))),
      );
      return rows.map((r) => ({ person: ref('core.person', r.id) }));
    },

    /** Labels like "Three Circles · Sam Lee", only for the maker's own focuses. */
    'refs.resolve': async ({ refs }, ctx) => {
      const ids = refs.filter((r) => r.type === 'pipeline.focus').map((r) => r.id);
      if (!ids.length || !ctx.user) return [];
      const maker = ctx.user.personId;
      const rows = await ctx.tx((tx) =>
        tx
          .select({ id: focus.id, label: option.label, removedAt: focus.removedAt, discipleId: discipleship.discipleId })
          .from(focus)
          .innerJoin(discipleship, eq(discipleship.id, focus.discipleshipId))
          .innerJoin(option, eq(option.id, focus.optionId))
          .where(
            and(
              inArray(
                focus.id,
                ids.filter((i) => /^[0-9a-f-]{36}$/.test(i)),
              ),
              eq(discipleship.makerId, maker),
            ),
          ),
      );
      const people = await ctx.directory.getPeople([...new Set(rows.map((r) => r.discipleId))]);
      return rows.map((r) => {
        const p = people.find((x) => x.id === r.discipleId);
        return {
          ref: ref('pipeline.focus', r.id),
          label: `${r.label} · ${p ? ctx.directory.displayName(p) : 'Someone'}`,
          href: `/pipeline/people/${r.discipleId}?focus=${r.id}`,
          ...(r.removedAt ? { deleted: true } : {}),
        };
      });
    },
  },
  on: {
    /** Square launched a track: add a milestone note to the linked focus. Idempotent per event id. */
    'square.launched': async (event: EventEnvelope, ctx) => {
      const p = eventContracts['square.launched'].safeParse(event.payload);
      if (!p.success || p.data.skill?.type !== 'pipeline.focus') return;
      const { maker, disciple, skill } = p.data;
      await ctx.tx(async (tx) => {
        const [row] = await tx
          .select({ id: focus.id })
          .from(focus)
          .innerJoin(discipleship, eq(discipleship.id, focus.discipleshipId))
          .where(and(eq(focus.id, skill.id), eq(discipleship.makerId, maker.id), eq(discipleship.discipleId, disciple.id)));
        if (!row) return;
        await tx
          .insert(focusNote)
          .values({
            communityId: ctx.communityId,
            focusId: row.id,
            at: event.occurredAt,
            body: 'Launched in a Discipleship Square (D4): ready to teach someone else.',
            milestone: true,
            sourceEvent: `square.launched:${p.data.track.id}`,
          })
          .onConflictDoNothing();
      });
    },
  },
  api: router,
  settings: PipelineSettings,
});
