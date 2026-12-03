import { moduleDb, sql } from '@hct/kernel-sdk/db';
import { check, index, integer, jsonb, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const { schema, table, id, communityId, personId } = moduleDb('square');
export { schema };

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** One disciple, one skill, one maker. Only the maker ever reads these rows. */
export const track = table(
  'track',
  {
    id: id(),
    communityId: communityId(),
    discipleId: personId('disciple_id'),
    makerId: personId('maker_id'),
    skillRef: jsonb('skill_ref').$type<{ type: string; id: string }>(),
    skillText: text('skill_text'),
    /** The skill's label when the track was started, shown struck through if the Ref is gone. */
    skillLabel: text('skill_label'),
    stage: integer('stage').notNull().default(1),
    status: text('status', { enum: ['active', 'launched', 'closed'] })
      .notNull()
      .default('active'),
    startedAt: ts('started_at').notNull().defaultNow(),
    stageSince: ts('stage_since').notNull().defaultNow(),
  },
  (t) => [
    check('track_stage_ck', sql`stage between 1 and 4`),
    check('track_skill_ck', sql`(skill_ref is null) <> (skill_text is null)`),
    index('track_maker_idx').on(t.makerId, t.status),
    uniqueIndex('track_active_ref_uq')
      .on(t.discipleId, t.makerId, sql`(skill_ref ->> 'type')`, sql`(skill_ref ->> 'id')`)
      .where(sql`status = 'active' and skill_ref is not null`),
  ],
);

export const stageChange = table('stage_change', {
  id: id(),
  communityId: communityId(),
  trackId: uuid('track_id')
    .notNull()
    .references(() => track.id, { onDelete: 'cascade' }),
  /** Null on the first row (the track starting). */
  fromStage: integer('from_stage'),
  toStage: integer('to_stage').notNull(),
  at: ts('at').notNull().defaultNow(),
  by: personId('by'),
  note: text('note'),
});
