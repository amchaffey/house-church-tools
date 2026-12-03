import { moduleDb } from '@hct/kernel-sdk/db';
import { boolean, date, index, integer, jsonb, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

const { schema, table, id, communityId, personId, createdAt } = moduleDb('agenda');
export { schema };

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const optPerson = (name: string) => uuid(name);

/** Its own record, not a kernel Meeting (those are the weekly house church). */
export const meeting = table(
  'meeting',
  {
    id: id(),
    communityId: communityId(),
    title: text('title').notNull(),
    startsAt: ts('starts_at').notNull(),
    place: text('place').notNull().default(''),
    picksDueOn: date('picks_due_on', { mode: 'string' }).notNull(),
    finalizeDueOn: date('finalize_due_on', { mode: 'string' }).notNull(),
    status: text('status', { enum: ['scheduled', 'published', 'in_progress', 'closed', 'cancelled'] })
      .notNull()
      .default('scheduled'),
    noteTakerId: optPerson('note_taker_id'),
    houseChurchMeetingRef: uuid('house_church_meeting_ref'),
    previousId: uuid('previous_id'),
    /** { current: step|null, steps: { [step]: { startedAt: iso|null, elapsedMs: number } } } */
    stepTimes: jsonb('step_times').$type<StepTimes>().notNull().default({ current: null, steps: {} }),
    publishedAt: ts('published_at'),
    startedAt: ts('started_at'),
    closedAt: ts('closed_at'),
    createdBy: optPerson('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('agenda_meeting_starts_idx').on(t.communityId, t.startsAt)],
);

export interface StepTimes {
  current: string | null;
  steps: Record<string, { startedAt: string | null; elapsedMs: number }>;
}

export const invite = table(
  'invite',
  {
    id: id(),
    communityId: communityId(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meeting.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id'),
    personId: uuid('person_id'),
  },
  (t) => [index('agenda_invite_meeting_idx').on(t.meetingId)],
);

export const topic = table(
  'topic',
  {
    id: id(),
    communityId: communityId(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meeting.id, { onDelete: 'cascade' }),
    authorId: personId('author_id'),
    kind: text('kind', { enum: ['topic', 'highlight'] })
      .notNull()
      .default('topic'),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    leadersOnly: boolean('leaders_only').notNull().default(false),
    status: text('status', { enum: ['inbox', 'agenda', 'next', 'merged', 'withdrawn'] })
      .notNull()
      .default('inbox'),
    agendaOrder: integer('agenda_order'),
    minutes: integer('minutes'),
    mergedIntoId: uuid('merged_into_id'),
    carriedFromId: uuid('carried_from_id'),
    /** Set once this topic has been copied to a later meeting (so it carries forward only once). */
    carriedToId: uuid('carried_to_id'),
    createdAt: createdAt(),
  },
  (t) => [index('agenda_topic_meeting_idx').on(t.meetingId)],
);

/** "Me too" */
export const topicSupport = table(
  'topic_support',
  {
    id: id(),
    communityId: communityId(),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => topic.id, { onDelete: 'cascade' }),
    personId: personId(),
  },
  (t) => [unique('agenda_topic_support_uq').on(t.topicId, t.personId)],
);

export const topicComment = table('topic_comment', {
  id: id(),
  communityId: communityId(),
  topicId: uuid('topic_id')
    .notNull()
    .references(() => topic.id, { onDelete: 'cascade' }),
  authorId: personId('author_id'),
  body: text('body').notNull(),
  createdAt: createdAt(),
});

export const pick = table(
  'pick',
  {
    id: id(),
    communityId: communityId(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meeting.id, { onDelete: 'cascade' }),
    personId: personId(),
    topicId: uuid('topic_id')
      .notNull()
      .references(() => topic.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
  },
  (t) => [
    unique('agenda_pick_rank_uq').on(t.meetingId, t.personId, t.rank),
    unique('agenda_pick_topic_uq').on(t.meetingId, t.personId, t.topicId),
  ],
);

export const note = table(
  'note',
  {
    id: id(),
    communityId: communityId(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meeting.id, { onDelete: 'cascade' }),
    step: text('step', { enum: ['open_prayer', 'schedule', 'outbox_review', 'mapping', 'topic', 'confirm', 'close_prayer'] }).notNull(),
    topicId: uuid('topic_id'),
    at: ts('at').notNull().defaultNow(),
    body: text('body').notNull(),
    authorId: personId('author_id'),
  },
  (t) => [index('agenda_note_meeting_idx').on(t.meetingId)],
);

export const item = table(
  'item',
  {
    id: id(),
    communityId: communityId(),
    kind: text('kind', { enum: ['action', 'communication', 'deferred'] }).notNull(),
    title: text('title').notNull(),
    notes: text('notes').notNull().default(''),
    dueOn: date('due_on', { mode: 'string' }),
    revisitOn: date('revisit_on', { mode: 'string' }),
    receiverText: text('receiver_text'),
    status: text('status', { enum: ['open', 'done', 'dropped'] })
      .notNull()
      .default('open'),
    doneAt: ts('done_at'),
    doneBy: optPerson('done_by'),
    /** Null for items imported from the old Ministry Map action list. */
    meetingId: uuid('meeting_id').references(() => meeting.id, { onDelete: 'set null' }),
    topicId: uuid('topic_id'),
    noteId: uuid('note_id'),
    leadersOnly: boolean('leaders_only').notNull().default(false),
    createdBy: optPerson('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('agenda_item_status_idx').on(t.communityId, t.status)],
);

export const itemPerson = table(
  'item_person',
  {
    id: id(),
    communityId: communityId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => item.id, { onDelete: 'cascade' }),
    personId: uuid('person_id'),
    groupId: uuid('group_id'),
    role: text('role', { enum: ['owner', 'communicator', 'receiver'] })
      .notNull()
      .default('owner'),
  },
  (t) => [index('agenda_item_person_item_idx').on(t.itemId)],
);

export const itemUpdate = table('item_update', {
  id: id(),
  communityId: communityId(),
  itemId: uuid('item_id')
    .notNull()
    .references(() => item.id, { onDelete: 'cascade' }),
  authorId: personId('author_id'),
  body: text('body').notNull().default(''),
  statusTo: text('status_to'),
  createdAt: createdAt(),
});

/** Idempotency log for emails: one row per (template, recipient, subject id, date). Not one of the ten design tables. */
export const emailLog = table(
  'email_log',
  {
    id: id(),
    communityId: communityId(),
    template: text('template').notNull(),
    recipientId: personId('recipient_id'),
    subjectId: text('subject_id').notNull(),
    day: text('day').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('agenda_email_log_uq').on(t.template, t.recipientId, t.subjectId, t.day)],
);

/** "Can't make it" from the agenda email. One row per person and meeting. */
export const cantMake = table(
  'cant_make',
  {
    id: id(),
    communityId: communityId(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meeting.id, { onDelete: 'cascade' }),
    personId: personId(),
    createdAt: createdAt(),
  },
  (t) => [unique('agenda_cant_make_uq').on(t.meetingId, t.personId)],
);
