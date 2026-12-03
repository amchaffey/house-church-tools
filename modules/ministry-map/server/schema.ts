import { moduleDb } from '@hct/kernel-sdk/db';
import { person } from '@hct/kernel-sdk/db';
import { sql } from 'drizzle-orm';
import { boolean, check, integer, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const { schema, table, id, communityId, createdAt } = moduleDb('ministry-map');
export { schema };

/** Who did it: kept (as null) when that person is deleted. Subject columns cascade instead. */
const personRef = (name: string) => uuid(name).references(() => person.id, { onDelete: 'set null' });

/** An ordered engagement level. Seeded: D-Group, Invest, Involve, Invite, Intercede. */
export const tier = table(
  'tier',
  {
    id: id(),
    communityId: communityId(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    sort: integer('sort').notNull().default(0),
    holdsGroups: boolean('holds_groups').notNull().default(false),
    overlooked: boolean('overlooked').notNull().default(true),
  },
  (t) => [unique('mm_tier_name_uq').on(t.communityId, t.name)],
);

export const dgroup = table('dgroup', {
  id: id(),
  communityId: communityId(),
  name: text('name').notNull(),
  splitValue: text('split_value').notNull().default(''),
  leaderPersonId: uuid('leader_person_id').references(() => person.id, { onDelete: 'set null' }),
  sort: integer('sort').notNull().default(0),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});

/** A person is on the map only when placed. dgroup_id only when the tier holds groups. */
export const placement = table('placement', {
  personId: uuid('person_id')
    .primaryKey()
    .references(() => person.id, { onDelete: 'cascade' }),
  communityId: communityId(),
  tierId: uuid('tier_id')
    .notNull()
    .references(() => tier.id, { onDelete: 'restrict' }),
  dgroupId: uuid('dgroup_id').references(() => dgroup.id, { onDelete: 'set null' }),
  sort: integer('sort').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = table(
  'session',
  {
    id: id(),
    communityId: communityId(),
    name: text('name').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    status: text('status', { enum: ['open', 'closed'] })
      .notNull()
      .default('open'),
    startedBy: personRef('started_by'),
  },
  (t) => [uniqueIndex('mm_one_open_session').on(t.communityId).where(sql`status = 'open'`)],
);

export const connection = table(
  'connection',
  {
    id: id(),
    communityId: communityId(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => session.id, { onDelete: 'cascade' }),
    aId: uuid('a_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    bId: uuid('b_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['connection', 'planned'] }).notNull(),
    note: text('note').notNull().default(''),
    createdBy: personRef('created_by'),
    createdAt: createdAt(),
  },
  (t) => [unique('mm_connection_pair_uq').on(t.sessionId, t.aId, t.bId), check('mm_connection_order', sql`a_id < b_id`)],
);

/** Manual disciple links, maker -> disciple. D-Group links are computed, never stored. */
export const discipleship = table(
  'discipleship',
  {
    communityId: communityId(),
    makerId: uuid('maker_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    discipleId: uuid('disciple_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    createdBy: personRef('created_by'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.communityId, t.makerId, t.discipleId] }), check('mm_disciple_distinct', sql`maker_id <> disciple_id`)],
);

/** Old id -> new id for the one-time import (kind: people, groups, sessions, legacy, notes, actions). Dropped after cutover. */
export const importMap = table(
  'import_map',
  {
    communityId: communityId(),
    kind: text('kind').notNull(),
    oldId: text('old_id').notNull(),
    newId: text('new_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.communityId, t.kind, t.oldId] })],
);
