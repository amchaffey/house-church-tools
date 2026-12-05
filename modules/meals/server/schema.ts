import { moduleDb, person } from '@hct/kernel-sdk/db';
import { integer, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const { schema, table, id, communityId, personId, meetingId, createdAt } = moduleDb('meals');
export { schema };

export const theme = table('theme', {
  id: id(),
  communityId: communityId(),
  name: text('name').notNull(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});

export const themeItem = table('theme_item', {
  id: id(),
  communityId: communityId(),
  themeId: uuid('theme_id')
    .notNull()
    .references(() => theme.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  position: integer('position').notNull().default(0),
});

export const plan = table(
  'plan',
  {
    id: id(),
    communityId: communityId(),
    meetingId: meetingId(),
    themeId: uuid('theme_id').references(() => theme.id, { onDelete: 'set null' }),
    chosenBy: uuid('chosen_by').references(() => person.id, { onDelete: 'set null' }),
  },
  (t) => [unique('plan_meeting_uq').on(t.meetingId)],
);

export const item = table('item', {
  id: id(),
  communityId: communityId(),
  meetingId: meetingId(),
  label: text('label').notNull(),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  standingKey: text('standing_key'),
  addedBy: uuid('added_by').references(() => person.id, { onDelete: 'set null' }),
  claimedBy: uuid('claimed_by').references(() => person.id, { onDelete: 'set null' }),
  /** Set instead of `claimedBy` when a guest (not signed in) claimed the item. */
  guestName: text('guest_name'),
  position: integer('position').notNull().default(0),
});

export const rsvp = table(
  'rsvp',
  {
    id: id(),
    communityId: communityId(),
    meetingId: meetingId(),
    householdId: uuid('household_id').notNull(),
    answer: text('answer', { enum: ['yes', 'no'] }).notNull(),
    adults: integer('adults').notNull().default(0),
    kids3Up: integer('kids_3_up').notNull().default(0),
    kidsUnder3: integer('kids_under_3').notNull().default(0),
    guests: integer('guests').notNull().default(0),
    answeredBy: uuid('answered_by').references(() => person.id, { onDelete: 'set null' }),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('rsvp_meeting_household_uq').on(t.meetingId, t.householdId)],
);

/** A guest's RSVP (not signed in, no household), kept by name per meeting. They count for food; allergies are never asked. */
export const guestRsvp = table(
  'guest_rsvp',
  {
    id: id(),
    communityId: communityId(),
    meetingId: meetingId(),
    name: text('name').notNull(),
    adults: integer('adults').notNull().default(1),
    kids3Up: integer('kids_3_up').notNull().default(0),
    kidsUnder3: integer('kids_under_3').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [unique('guest_rsvp_meeting_name_uq').on(t.meetingId, t.name)],
);

export const dietary = table(
  'dietary',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    communityId: communityId(),
    allergies: text('allergies').array().notNull().default(sql`'{}'::text[]`),
    note: text('note'),
  },
  (t) => [primaryKey({ columns: [t.communityId, t.personId] })],
);

/** One row per email sent (idempotence for the RSVP sweeps). */
export const emailLog = table(
  'email_log',
  {
    id: id(),
    communityId: communityId(),
    meetingId: meetingId(),
    kind: text('kind', { enum: ['rsvp', 'reminder'] }).notNull(),
    personId: personId(),
    sentAt: createdAt(),
  },
  (t) => [unique('email_log_uq').on(t.meetingId, t.kind, t.personId)],
);
