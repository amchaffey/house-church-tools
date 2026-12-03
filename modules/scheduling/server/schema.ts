import { moduleDb, person } from '@hct/kernel-sdk/db';
import { boolean, integer, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { check, index, primaryKey, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { ConstraintSpec } from '../shared/constraints.ts';

const { schema, table, id, communityId, personId, meetingId, createdAt } = moduleDb('scheduling');
export { schema };

const hh = () => uuid('household_id');
const optPerson = () => uuid('person_id');

export const scheduleType = table(
  'schedule_type',
  {
    id: id(),
    communityId: communityId(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    assigneeKind: text('assignee_kind', { enum: ['person', 'household'] }).notNull(),
    slots: integer('slots').notNull().default(1),
    constraints: jsonb('constraints').$type<ConstraintSpec[]>().notNull().default([]),
    skipKinds: text('skip_kinds').array().notNull().default(sql`'{}'::text[]`),
    setsLocation: boolean('sets_location').notNull().default(false),
    hasTopic: boolean('has_topic').notNull().default(false),
    hue: text('hue').notNull().default('slate'),
    /** line label on the Meetings page and calendar, e.g. HOST */
    fragmentKey: text('fragment_key').notNull(),
    fragmentLabel: text('fragment_label').notNull(),
    fragmentOrder: integer('fragment_order').notNull().default(50),
    position: integer('position').notNull().default(0),
  },
  (t) => [unique('schedule_type_key_uq').on(t.communityId, t.key)],
);

export const rosterEntry = table(
  'roster_entry',
  {
    id: id(),
    communityId: communityId(),
    scheduleTypeId: uuid('schedule_type_id')
      .notNull()
      .references(() => scheduleType.id, { onDelete: 'cascade' }),
    personId: optPerson(),
    householdId: hh(),
    createdAt: createdAt(),
  },
  (t) => [
    check('roster_one_id', sql`(${t.personId} is null) <> (${t.householdId} is null)`),
    uniqueIndex('roster_person_uq').on(t.scheduleTypeId, t.personId),
    uniqueIndex('roster_household_uq').on(t.scheduleTypeId, t.householdId),
  ],
);

/** A row means "not available". Absent = available. */
export const unavailable = table(
  'unavailable',
  {
    id: id(),
    communityId: communityId(),
    meetingId: meetingId(),
    personId: optPerson(),
    householdId: hh(),
    source: text('source', { enum: ['app', 'email'] })
      .notNull()
      .default('app'),
    createdAt: createdAt(),
  },
  (t) => [
    check('unavailable_one_id', sql`(${t.personId} is null) <> (${t.householdId} is null)`),
    uniqueIndex('unavailable_person_uq').on(t.meetingId, t.personId),
    uniqueIndex('unavailable_household_uq').on(t.meetingId, t.householdId),
  ],
);

/** A draft row with both ids null means "cleared in the draft". */
export const assignment = table(
  'assignment',
  {
    id: id(),
    communityId: communityId(),
    meetingId: meetingId(),
    scheduleTypeId: uuid('schedule_type_id')
      .notNull()
      .references(() => scheduleType.id, { onDelete: 'cascade' }),
    slot: integer('slot').notNull().default(1),
    personId: optPerson(),
    householdId: hh(),
    note: text('note'),
    locked: boolean('locked').notNull().default(false),
    state: text('state', { enum: ['draft', 'published'] }).notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [unique('assignment_slot_uq').on(t.meetingId, t.scheduleTypeId, t.slot, t.state), index('assignment_person_idx').on(t.personId)],
);

export const availabilityRequest = table('availability_request', {
  id: id(),
  communityId: communityId(),
  scheduleTypeId: uuid('schedule_type_id')
    .notNull()
    .references(() => scheduleType.id, { onDelete: 'cascade' }),
  fromMeeting: uuid('from_meeting').notNull(),
  toMeeting: uuid('to_meeting').notNull(),
  fromDate: timestamp('from_date', { withTimezone: true }).notNull(),
  toDate: timestamp('to_date', { withTimezone: true }).notNull(),
  replyBy: timestamp('reply_by', { withTimezone: true }),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
});

export const availabilityReply = table(
  'availability_reply',
  {
    id: id(),
    communityId: communityId(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => availabilityRequest.id, { onDelete: 'cascade' }),
    personId: personId(),
    repliedAt: createdAt(),
  },
  (t) => [unique('availability_reply_uq').on(t.requestId, t.personId)],
);

/** The "In childcare" designation on a child. */
export const childCare = table(
  'child_care',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    communityId: communityId(),
  },
  (t) => [primaryKey({ columns: [t.communityId, t.personId] })],
);

/** A meeting's override of its kind's default for one schedule. */
export const meetingNeed = table(
  'meeting_need',
  {
    id: id(),
    communityId: communityId(),
    meetingId: meetingId(),
    scheduleTypeId: uuid('schedule_type_id')
      .notNull()
      .references(() => scheduleType.id, { onDelete: 'cascade' }),
    needed: boolean('needed').notNull(),
  },
  (t) => [unique('meeting_need_uq').on(t.meetingId, t.scheduleTypeId)],
);
