import { moduleDb, sql } from '@hct/kernel-sdk/db';
import { boolean, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const { schema, table, id, communityId, personId, createdAt } = moduleDb('pipeline');
export { schema };

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const pipeline = table(
  'pipeline',
  {
    id: id(),
    communityId: communityId(),
    name: text('name').notNull(),
  },
  (t) => [unique('pipeline_community_uq').on(t.communityId)],
);

export const level = table('level', {
  id: id(),
  communityId: communityId(),
  pipelineId: uuid('pipeline_id')
    .notNull()
    .references(() => pipeline.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  position: text('position').notNull(),
  archivedAt: ts('archived_at'),
});

export const column = table('column', {
  id: id(),
  communityId: communityId(),
  pipelineId: uuid('pipeline_id')
    .notNull()
    .references(() => pipeline.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['role', 'growth'] })
    .notNull()
    .default('growth'),
  offersSquare: boolean('offers_square').notNull().default(false),
  position: text('position').notNull(),
  archivedAt: ts('archived_at'),
});

export const option = table('option', {
  id: id(),
  communityId: communityId(),
  levelId: uuid('level_id')
    .notNull()
    .references(() => level.id, { onDelete: 'cascade' }),
  columnId: uuid('column_id')
    .notNull()
    .references(() => column.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  help: text('help'),
  position: text('position').notNull(),
  archivedAt: ts('archived_at'),
});

/** One maker's private record about one disciple. Only the maker ever reads these rows. */
export const discipleship = table(
  'discipleship',
  {
    id: id(),
    communityId: communityId(),
    makerId: personId('maker_id'),
    discipleId: personId('disciple_id'),
    addedByHand: boolean('added_by_hand').notNull().default(false),
    hiddenAt: ts('hidden_at'),
    createdAt: createdAt(),
  },
  (t) => [unique('discipleship_pair_uq').on(t.makerId, t.discipleId)],
);

export const roleState = table(
  'role_state',
  {
    communityId: communityId(),
    discipleshipId: uuid('discipleship_id')
      .notNull()
      .references(() => discipleship.id, { onDelete: 'cascade' }),
    optionId: uuid('option_id')
      .notNull()
      .references(() => option.id, { onDelete: 'cascade' }),
    active: boolean('active').notNull().default(false),
    changedAt: ts('changed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.discipleshipId, t.optionId] })],
);

export const focus = table(
  'focus',
  {
    id: id(),
    communityId: communityId(),
    discipleshipId: uuid('discipleship_id')
      .notNull()
      .references(() => discipleship.id, { onDelete: 'cascade' }),
    optionId: uuid('option_id')
      .notNull()
      .references(() => option.id, { onDelete: 'cascade' }),
    addedAt: ts('added_at').notNull().defaultNow(),
    removedAt: ts('removed_at'),
  },
  (t) => [
    // one live focus per option per disciple, even under concurrent adds
    uniqueIndex('focus_active_uq').on(t.discipleshipId, t.optionId).where(sql`removed_at is null`),
  ],
);

/** Private to the maker, so not the kernel note table. `sourceEvent` makes event-made notes idempotent. */
export const focusNote = table(
  'focus_note',
  {
    id: id(),
    communityId: communityId(),
    focusId: uuid('focus_id')
      .notNull()
      .references(() => focus.id, { onDelete: 'cascade' }),
    at: ts('at').notNull().defaultNow(),
    body: text('body').notNull(),
    milestone: boolean('milestone').notNull().default(false),
    sourceEvent: text('source_event'),
  },
  (t) => [unique('focus_note_event_uq').on(t.sourceEvent)],
);
