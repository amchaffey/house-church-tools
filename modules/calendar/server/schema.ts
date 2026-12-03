import { moduleDb, person } from '@hct/kernel-sdk/db';
import { jsonb, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

const { schema, table, id, communityId, createdAt } = moduleDb('calendar');
export { schema };

/** The church Google account, connected once by an admin. One row per house church. */
export const googleAccount = table(
  'google_account',
  {
    id: id(),
    communityId: communityId(),
    email: text('email').notNull(),
    /** AES-GCM encrypted with a key derived from APP_SECRET */
    refreshToken: text('refresh_token').notNull(),
    connectedBy: uuid('connected_by').references(() => person.id, { onDelete: 'set null' }),
    connectedAt: createdAt(),
  },
  (t) => [unique('google_account_community_uq').on(t.communityId)],
);

/** An event this app wrote. `key` is `meeting:<id>` or a provider key such as `agenda:meeting:<id>`. */
export const event = table(
  'event',
  {
    id: id(),
    communityId: communityId(),
    key: text('key').notNull(),
    meetingId: uuid('meeting_id'),
    googleEventId: text('google_event_id').notNull(),
    calendarId: text('calendar_id').notNull(),
    contentHash: text('content_hash').notNull(),
    visibleHash: text('visible_hash').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('calendar_event_key_uq').on(t.communityId, t.key, t.calendarId)],
);

export const syncRun = table('sync_run', {
  id: id(),
  communityId: communityId(),
  at: createdAt(),
  mode: text('mode').notNull(),
  status: text('status').notNull(),
  summary: jsonb('summary').$type<Record<string, unknown>>().notNull().default({}),
});
