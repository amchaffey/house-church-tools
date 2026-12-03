import { uuidv7 } from '@hct/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  type PgColumnBuilderBase,
  type PgTableExtraConfigValue,
  pgPolicy,
  pgSchema,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { community, meeting, person } from './core.ts';

/** Postgres schema name for a module id: `ministry-map` -> `ministry_map`. */
export const schemaNameFor = (moduleId: string) => moduleId.replace(/-/g, '_');

/**
 * RLS policy: rows are visible/writable only when `community_id` equals the transaction's
 * `app.community_id` (set by ctx.tx). `crossCommunityRead` additionally allows SELECT in a
 * transaction opened with `ctx.tx(fn, { crossCommunity: true })` (modules that declare
 * `tenancy: { crossCommunityRead: true }`, i.e. the Songbook's shared songs).
 */
export interface CrossOpts {
  /** Rows of other house churches may be read (in a `crossCommunity` transaction) only while `column` (a boolean column, plain identifier) is true. */
  crossCommunityRead?: { column: string };
  /** Rows of other house churches may be updated while `column` (a boolean column, plain identifier) is true. */
  crossCommunityUpdate?: { column: string };
}

export function communityPolicy(name: string, _communityIdColumn: AnyPgColumn, opts: CrossOpts = {}) {
  // plain SQL (no column interpolation): drizzle-kit drops interpolated columns from policy expressions
  const match = sql`community_id = nullif(current_setting('app.community_id', true), '')::uuid`;
  return [
    pgPolicy(`${name}_community`, {
      as: 'permissive',
      for: 'all',
      using: match,
      withCheck: match,
    }),
    // Policy names carry the column so scripts/db-push.ts can repair them.
    ...(opts.crossCommunityRead
      ? [
          pgPolicy(`${name}_cross_read_${opts.crossCommunityRead.column}`, {
            as: 'permissive',
            for: 'select',
            using: sql`current_setting('app.cross_community', true) = 'on' and ${sql.raw(opts.crossCommunityRead.column)}`,
          }),
        ]
      : []),
    // UPDATE (never insert/delete) of another house church's rows, only where `<column>` is true (Songbook: `shared`), and only
    // in a transaction opened with `crossCommunityUpdate: true` (or `churchAdmin: true`, which the kernel allows only for
    // church admins and which may also clear the flag). Policy names carry the column so scripts/db-push.ts can repair them.
    ...(opts.crossCommunityUpdate
      ? [
          pgPolicy(`${name}_cross_update_${opts.crossCommunityUpdate.column}`, {
            as: 'permissive',
            for: 'update',
            using: sql`current_setting('app.cross_update', true) = 'on' and ${sql.raw(opts.crossCommunityUpdate.column)}`,
            withCheck: sql`current_setting('app.cross_update', true) = 'on' and ${sql.raw(opts.crossCommunityUpdate.column)}`,
          }),
          pgPolicy(`${name}_church_admin_update_${opts.crossCommunityUpdate.column}`, {
            as: 'permissive',
            for: 'update',
            using: sql`current_setting('app.church_admin', true) = 'on' and ${sql.raw(opts.crossCommunityUpdate.column)}`,
            withCheck: sql`current_setting('app.church_admin', true) = 'on'`,
          }),
          // a church admin may read every row (their UPDATE/RETURNING and import de-duplication must see the rows they touch)
          pgPolicy(`${name}_church_admin_read`, {
            as: 'permissive',
            for: 'select',
            using: sql`current_setting('app.church_admin', true) = 'on'`,
          }),
          // a church admin may add rows for any house church (Songbook import into a chosen house church)
          pgPolicy(`${name}_church_admin_insert`, {
            as: 'permissive',
            for: 'insert',
            withCheck: sql`current_setting('app.church_admin', true) = 'on'`,
          }),
        ]
      : []),
  ];
}

/**
 * Everything a module needs to declare its tables:
 *
 *   const { table, id, communityId, personId, createdAt } = moduleDb('prayer');
 *   export const request = table('request', {
 *     id: id(), communityId: communityId(), personId: personId(), text: text('text').notNull(),
 *     createdAt: createdAt(),
 *   });
 *
 * `table()` puts the table in the module's own schema, enables row level security and adds the
 * community isolation policy. The table MUST have a `communityId` column (use communityId()).
 * For a table with no community (rare) use `schema.table(...)` directly.
 */
export function moduleDb(moduleId: string, opts: CrossOpts = {}) {
  const schema = pgSchema(schemaNameFor(moduleId));
  return {
    schema,
    /** uuidv7 primary key column named `id` */
    id: () => uuid('id').primaryKey().$defaultFn(uuidv7),
    /** NOT NULL community_id -> core.community, cascade on delete */
    communityId: () =>
      uuid('community_id')
        .notNull()
        .references(() => community.id, { onDelete: 'cascade' }),
    /** NOT NULL person reference -> core.person (cascades on hard delete). Pass a column name. */
    personId: (name = 'person_id') =>
      uuid(name)
        .notNull()
        .references(() => person.id, { onDelete: 'cascade' }),
    /** NOT NULL meeting reference -> core.meeting */
    meetingId: (name = 'meeting_id') =>
      uuid(name)
        .notNull()
        .references(() => meeting.id, { onDelete: 'cascade' }),
    createdAt: () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    table: <TName extends string, TCols extends Record<string, PgColumnBuilderBase> & { communityId: PgColumnBuilderBase }>(
      name: TName,
      columns: TCols,
      extra?: (self: { [K in keyof TCols]: AnyPgColumn }) => PgTableExtraConfigValue[],
    ) =>
      schema
        .table(name, columns, (t) => [
          ...communityPolicy(name, (t as unknown as { communityId: AnyPgColumn }).communityId, opts),
          ...(extra ? extra(t as never) : []),
        ])
        .enableRLS(),
  };
}
