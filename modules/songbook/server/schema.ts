import { meeting, moduleDb } from '@hct/kernel-sdk/db';
import { sql } from 'drizzle-orm';
import { boolean, customType, date, index, integer, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

// Songs are the one cross-house-church table: readable everywhere (the module filters to own + shared), and a shared
// song can be edited for everyone through the cross-community UPDATE policy.
const songDb = moduleDb('songbook', { crossCommunityRead: { column: 'shared' }, crossCommunityUpdate: { column: 'shared' } });
const { schema, table, id, communityId, createdAt } = songDb;
const setDb = moduleDb('songbook');

export { schema };

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/** A song. `communityId` is the owning house church. */
export const song = table(
  'song',
  {
    id: id(),
    communityId: communityId(),
    shared: boolean('shared').notNull().default(false),
    title: text('title').notNull(),
    artist: text('artist'),
    defaultKey: text('default_key'),
    tempo: integer('tempo'),
    timeSig: text('time_sig'),
    ccliSongNo: text('ccli_song_no'),
    copyright: text('copyright'),
    /** ChordPro */
    body: text('body').notNull().default(''),
    /** title (A), artist (B), lyrics without chords (C); simple config so prefix search works on any language */
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(artist, '')), 'B') || setweight(to_tsvector('simple', regexp_replace(coalesce(body, ''), '\\[[^\\]]*\\]|\\{[^}]*\\}', ' ', 'g')), 'C')`,
    ),
    copiedFromId: uuid('copied_from_id'),
    createdBy: uuid('created_by'),
    updatedBy: uuid('updated_by'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [index('song_search_idx').using('gin', t.search), index('song_community_idx').on(t.communityId, t.shared)],
);

/** A set of songs. At most one per house church is pinned (shown at the top). */
export const songSet = setDb.table(
  'song_set',
  {
    id: setDb.id(),
    communityId: setDb.communityId(),
    title: text('title').notNull(),
    forDate: date('for_date', { mode: 'string' }),
    meetingId: uuid('meeting_id')
      .references(() => meeting.id, { onDelete: 'set null' })
      .unique(),
    pinned: boolean('pinned').notNull().default(false),
    updatedBy: uuid('updated_by'),
    createdAt: setDb.createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('song_set_one_pinned').on(t.communityId).where(sql`pinned`)],
);

export const setItem = setDb.table(
  'set_item',
  {
    id: setDb.id(),
    communityId: setDb.communityId(),
    setId: uuid('set_id')
      .notNull()
      .references(() => songSet.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    songId: uuid('song_id')
      .notNull()
      .references(() => song.id),
    key: text('key'),
    note: text('note'),
  },
  (t) => [index('set_item_set_idx').on(t.setId, t.position), index('set_item_song_idx').on(t.songId)],
);
