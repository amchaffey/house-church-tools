import { ref } from '@hct/contracts';
import { defineModule } from '@hct/kernel-sdk';
import { and, eq, inArray } from '@hct/kernel-sdk/db';
import { DEFAULT_STAGES, SquareSettings } from '../shared/index.ts';
import { resolveSkills, router } from './router.ts';
import { track } from './schema.ts';
import * as tables from './schema.ts';

export default defineModule({
  id: 'square',
  permissions: {
    'square.access': { label: 'Use Discipleship Squares for your own disciples' },
    'square.settings.manage': { label: 'Edit the Discipleship Square stage text' },
  },
  db: tables,
  defaultGrants: { everyone: ['square.access'] },
  provides: {
    /**
     * PRIVACY: only the track's maker gets a section. The disciple, admins with `*` and everyone else get nothing.
     */
    'profile.summary': async ({ personId, viewerId, context }, ctx) => {
      if (!viewerId || viewerId === personId) return [];
      if (ctx.user && ctx.user.personId !== viewerId) return [];
      const target = await ctx.directory.getPerson(personId);
      if (!target || target.archivedAt) return [];
      const rows = await ctx.tx((tx) =>
        tx
          .select()
          .from(track)
          .where(and(eq(track.makerId, viewerId), eq(track.discipleId, personId), eq(track.status, 'active'))),
      );
      if (!rows.length) return [];
      const settings = await ctx.settings.get<SquareSettings>();
      const labels = await resolveSkills(ctx, rows);
      return [
        {
          module: 'square',
          title: 'Discipleship Squares',
          sensitive: true,
          items: rows.map((r) => {
            const st = (settings.stages ?? DEFAULT_STAGES)[r.stage - 1];
            return {
              label: labels.get(r.id)?.label ?? 'Skill',
              text: `${st?.name ?? `D${r.stage}`} · ${st?.posture ?? ''}`.trim(),
              at: r.stageSince,
              href: `/square/tracks/${r.id}`,
              ref: ref('square.track', r.id),
            };
          }),
        },
      ];
    },

    'refs.resolve': async ({ refs }, ctx) => {
      const ids = refs.filter((r) => r.type === 'square.track' && /^[0-9a-f-]{36}$/.test(r.id)).map((r) => r.id);
      if (!ids.length || !ctx.user) return [];
      const rows = await ctx.tx((tx) =>
        tx
          .select()
          .from(track)
          .where(and(inArray(track.id, ids), eq(track.makerId, ctx.user!.personId))),
      );
      const people = await ctx.directory.getPeople([...new Set(rows.map((r) => r.discipleId))]);
      const labels = await resolveSkills(ctx, rows);
      return rows.map((r) => {
        const p = people.find((x) => x.id === r.discipleId);
        return {
          ref: ref('square.track', r.id),
          label: `${labels.get(r.id)?.label ?? 'Skill'} · ${p ? ctx.directory.displayName(p) : 'Someone'}`,
          href: `/square/tracks/${r.id}`,
        };
      });
    },
  },
  api: router,
  settings: SquareSettings,
});
