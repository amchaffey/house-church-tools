import { moduleDb } from '@hct/kernel-sdk/db';
import { boolean, date, jsonb, primaryKey, smallint, text, time, timestamp, uuid } from 'drizzle-orm/pg-core';
import { person } from '@hct/kernel-sdk/db';

const { schema, table, id, communityId, personId, createdAt } = moduleDb('prayer');
export { schema };

export type RequestStatus = 'open' | 'answered' | 'closed';

export const request = table('request', {
  id: id(),
  communityId: communityId(),
  personId: personId(),
  authorId: uuid('author_id').references(() => person.id, { onDelete: 'set null' }),
  body: text('body').notNull(),
  source: jsonb('source').$type<{ type: string; id: string } | null>(),
  askedOn: date('asked_on', { mode: 'string' }).notNull(),
  status: text('status').$type<RequestStatus>().notNull().default('open'),
  resolvedOn: date('resolved_on', { mode: 'string' }),
  answerNote: text('answer_note'),
  answeredBy: uuid('answered_by').references(() => person.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const listEntry = table(
  'list_entry',
  {
    communityId: communityId(),
    ownerId: personId('owner_id'),
    personId: personId(),
    addedAt: createdAt(),
    lastEmailedAt: timestamp('last_emailed_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.personId] })],
);

export const reminder = table('reminder', {
  communityId: communityId(),
  ownerId: personId('owner_id').primaryKey(),
  weekdays: smallint('weekdays').notNull(),
  sendTime: time('send_time').notNull(),
  perEmail: smallint('per_email'),
  paused: boolean('paused').notNull().default(false),
  nextSendAt: timestamp('next_send_at', { withTimezone: true }),
});
