/**
 * Kernel tables, Postgres schema `core`. Modules may import these to declare foreign keys
 * (`person.id`, `meeting.id`, ...) and nothing else: never query core tables directly from a module,
 * use ctx.directory / ctx.meetings / ctx.notes.
 */
import { uuidv7 } from '@hct/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgSchema,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const core = pgSchema('core');

const pk = () => uuid('id').primaryKey().$defaultFn(uuidv7);
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();

export const church = core.table('church', {
  id: pk(),
  name: text('name').notNull(),
  ccliLicenseNo: text('ccli_license_no'),
  usageLine: text('usage_line').notNull().default('For use within {church name} only.'),
  /** IANA zone for every house church: meeting times, dates and emails. */
  timezone: text('timezone').notNull().default('America/Chicago'),
  createdAt: createdAt(),
});

export const community = core.table('community', {
  id: pk(),
  churchId: uuid('church_id')
    .notNull()
    .references(() => church.id),
  name: text('name').notNull(),
  /** 0 = Sunday ... 5 = Friday */
  meetingWeekday: integer('meeting_weekday').notNull().default(5),
  startTime: text('start_time').notNull().default('18:30'),
  endTime: text('end_time').notNull().default('21:30'),
  everyNWeeks: integer('every_n_weeks').notNull().default(1),
  /** First meeting of an every-N-weeks pattern; the server sets it to the next meeting date when the pattern changes. Not shown in the UI. */
  patternStart: date('pattern_start', { mode: 'string' }),
  glassSeed: integer('glass_seed').notNull().default(1),
  glassEnabled: boolean('glass_enabled').notNull().default(true),
  /** The house church page lives at /<pageSlug>. Set when the house church is created; a church admin can change it later. */
  pageSlug: text('page_slug').notNull().unique(),
  pageVerse: text('page_verse').notNull().default(''),
  /** Item group key (module id, `core.meeting`, `link:<id>`) -> who sees it. A missing key means members only. */
  pageVisibility: jsonb('page_visibility').$type<Record<string, 'anyone' | 'members'>>().notNull().default({}),
  archivedAt: ts('archived_at'),
  createdAt: createdAt(),
});

export const communityModule = core.table(
  'community_module',
  {
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    moduleKey: text('module_key').notNull(),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.communityId, t.moduleKey] })],
);

export const person = core.table(
  'person',
  {
    id: pk(),
    /** Null only for a church admin who has not been placed in a house church yet. */
    communityId: uuid('community_id').references(() => community.id),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    birthday: date('birthday', { mode: 'string' }),
    gender: text('gender'),
    status: text('status').notNull().default('member'),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    archivedAt: ts('archived_at'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('person_email_lower_uq').on(sql`lower(${t.email})`),
    index('person_community_idx').on(t.communityId),
    index('person_custom_gin').using('gin', t.custom),
  ],
);

export const household = core.table('household', {
  id: pk(),
  communityId: uuid('community_id')
    .notNull()
    .references(() => community.id),
  name: text('name').notNull(),
  address: text('address'),
  createdAt: createdAt(),
});

export const householdMember = core.table(
  'household_member',
  {
    householdId: uuid('household_id')
      .notNull()
      .references(() => household.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['adult', 'child'] })
      .notNull()
      .default('adult'),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.personId] })],
);

/* ---- Better Auth tables (text ids: Better Auth owns id generation; we pass uuidv7) ---- */

export const authUser = core.table('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  personId: uuid('person_id')
    .unique()
    .references(() => person.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const authSession = core.table('session', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => authUser.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const authAccount = core.table('account', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => authUser.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: ts('access_token_expires_at'),
  refreshTokenExpiresAt: ts('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const authVerification = core.table('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** One-time account setup links. Only the sha256 of the token is stored. */
export const invite = core.table('invite', {
  id: pk(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: createdAt(),
  usedAt: ts('used_at'),
});

/* ---- Access ---- */

export const group = core.table(
  'group',
  {
    id: pk(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** everyone = automatic membership of every person in the community */
    kind: text('kind', { enum: ['everyone', 'admins', 'leaders', 'custom'] })
      .notNull()
      .default('custom'),
    createdAt: createdAt(),
  },
  (t) => [unique('group_name_uq').on(t.communityId, t.name)],
);

export const groupMember = core.table(
  'group_member',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => group.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.personId] })],
);

export const grant = core.table(
  'grant',
  {
    id: pk(),
    /** Null only for `church.admin`. */
    communityId: uuid('community_id').references(() => community.id, { onDelete: 'cascade' }),
    personId: uuid('person_id').references(() => person.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id').references(() => group.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull(),
    /** Optional scope key, e.g. one schedule type. Null = all. */
    scope: text('scope'),
    createdAt: createdAt(),
  },
  (t) => [
    check('grant_target', sql`(${t.personId} is null) <> (${t.groupId} is null)`),
    index('grant_person_idx').on(t.personId),
    index('grant_group_idx').on(t.groupId),
  ],
);

export const moduleSeeded = core.table(
  'module_seeded',
  {
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    moduleKey: text('module_key').notNull(),
  },
  (t) => [primaryKey({ columns: [t.communityId, t.moduleKey] })],
);

/* ---- Directory extras ---- */

export const fieldDef = core.table(
  'field_def',
  {
    id: pk(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    label: text('label').notNull(),
    type: text('type', {
      enum: ['text', 'number', 'date', 'boolean', 'select', 'multiselect', 'person'],
    }).notNull(),
    options: jsonb('options').$type<string[]>().notNull().default([]),
    showInDirectory: boolean('show_in_directory').notNull().default(false),
    visibleTo: text('visible_to', { enum: ['everyone', 'leaders', 'admins'] })
      .notNull()
      .default('everyone'),
    position: integer('position').notNull().default(0),
  },
  (t) => [unique('field_def_key_uq').on(t.communityId, t.key)],
);

/** Editable lists: person statuses, meeting kinds. */
export const listItem = core.table(
  'list_item',
  {
    id: pk(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    list: text('list', { enum: ['status', 'meeting_kind'] }).notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    position: integer('position').notNull().default(0),
    archived: boolean('archived').notNull().default(false),
  },
  (t) => [unique('list_item_uq').on(t.communityId, t.list, t.key)],
);

export const note = core.table(
  'note',
  {
    id: pk(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => person.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    visibility: text('visibility', { enum: ['private', 'leaders', 'community'] })
      .notNull()
      .default('private'),
    source: jsonb('source').$type<{ type: string; id: string } | null>(),
    createdAt: createdAt(),
  },
  (t) => [index('note_person_idx').on(t.personId)],
);

/** One Zod-validated row per module per community. Module `notify` holds email switches. */
export const setting = core.table(
  'setting',
  {
    module: text('module').notNull(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    value: jsonb('value').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.module, t.communityId] })],
);

export const moduleRelease = core.table('module_release', {
  module: text('module').primaryKey(),
  mode: text('mode', { enum: ['develop', 'test', 'live'] })
    .notNull()
    .default('develop'),
  changedBy: uuid('changed_by').references(() => person.id, { onDelete: 'set null' }),
  changedAt: ts('changed_at').notNull().defaultNow(),
});

/* ---- Meetings ---- */

export const meeting = core.table(
  'meeting',
  {
    id: pk(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    status: text('status', { enum: ['planned', 'cancelled'] })
      .notNull()
      .default('planned'),
    kind: text('kind').notNull().default('regular'),
    title: text('title'),
    location: text('location'),
    note: text('note'),
    /** The pattern day (house church local date) this meeting was planned for. Kept when the meeting is moved, so the sweep never recreates it. */
    patternDate: date('pattern_date', { mode: 'string' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('meeting_start_uq').on(t.communityId, t.startsAt),
    unique('meeting_pattern_date_uq').on(t.communityId, t.patternDate),
    index('meeting_start_idx').on(t.startsAt),
  ],
);

/* ---- House church page ---- */

/** A button on the house church page, published by a tool (`ctx.page.publish`) or an admin link (`module = 'core'`, `kind = 'link'`). */
export const pageItem = core
  .table(
    'page_item',
    {
      id: pk(),
      communityId: uuid('community_id')
        .notNull()
        .references(() => community.id, { onDelete: 'cascade' }),
      module: text('module').notNull(),
      key: text('key').notNull(),
      kind: text('kind').notNull(),
      ref: jsonb('ref').$type<{ type: string; id: string } | null>(),
      title: text('title').notNull(),
      subtitle: text('subtitle'),
      /** Admin links only. */
      url: text('url'),
      section: text('section', { enum: ['week', 'always'] }).notNull(),
      meetingId: uuid('meeting_id').references(() => meeting.id, { onDelete: 'cascade' }),
      until: ts('until'),
      sort: integer('sort').notNull().default(0),
      publishedAt: ts('published_at').notNull().defaultNow(),
    },
    (t) => [
      unique('page_item_key_uq').on(t.communityId, t.module, t.key),
      index('page_item_community_idx').on(t.communityId),
      // plain SQL, like communityPolicy() in module.ts (which imports this file): scripts/db-push.ts repairs `*_community` policies
      pgPolicy('page_item_community', {
        as: 'permissive',
        for: 'all',
        using: sql`community_id = nullif(current_setting('app.community_id', true), '')::uuid`,
        withCheck: sql`community_id = nullif(current_setting('app.community_id', true), '')::uuid`,
      }),
    ],
  )
  .enableRLS();

/* ---- Notify / events ---- */

/** Every email attempt and every job/calendar write held by Develop mode. */
export const outbox = core.table(
  'outbox',
  {
    id: pk(),
    createdAt: createdAt(),
    kind: text('kind', { enum: ['email', 'job', 'calendar'] }).notNull(),
    moduleKey: text('module_key').notNull(),
    communityId: uuid('community_id'),
    /** sent | held (Develop mode) | console (no SMTP configured) | failed | disabled */
    status: text('status').notNull(),
    toAddress: text('to_address'),
    subject: text('subject'),
    body: text('body'),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index('outbox_created_idx').on(t.createdAt)],
);

/** Transactional outbox for events: written in the publisher's transaction, dispatched to pg-boss after commit. */
export const eventOutbox = core.table('event_outbox', {
  id: pk(),
  type: text('type').notNull(),
  communityId: uuid('community_id').notNull(),
  actor: jsonb('actor').$type<{ type: string; id: string } | null>(),
  payload: jsonb('payload').$type<unknown>(),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
  dispatchedAt: ts('dispatched_at'),
});

/** Delivery of one event to one module: delivered, failed (will retry), dead (gave up), held (module in Develop; replayed once released). */
export const eventDelivery = core.table(
  'event_delivery',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => eventOutbox.id, { onDelete: 'cascade' }),
    moduleKey: text('module_key').notNull(),
    status: text('status', { enum: ['delivered', 'failed', 'dead', 'held'] }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.moduleKey] }), index('event_delivery_status_idx').on(t.status)],
);

/* ---- Feedback ---- */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * A report a signed-in member sent from the app (a bug, an idea or a question). The kernel saves it first, then files a GitHub
 * issue; `status` says how far that got. Not row-level-secured: only the kernel and the Developer page read it.
 */
export const feedbackReport = core.table(
  'feedback_report',
  {
    id: serial('id').primaryKey(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['bug', 'idea', 'question'] }).notNull(),
    body: text('body').notNull(),
    context: jsonb('context').$type<Record<string, unknown>>().notNull().default({}),
    /** JPEG, up to 1.5 MB. Deleted 90 days after the report; `screenshotKey` is the unguessable /f/<key>.jpg address. */
    screenshot: bytea('screenshot'),
    screenshotKey: text('screenshot_key').unique(),
    /** saved = not on GitHub yet (retried hourly); sent = issue created; failed = gave up after 5 tries. */
    status: text('status', { enum: ['saved', 'sent', 'failed'] })
      .notNull()
      .default('saved'),
    attempts: integer('attempts').notNull().default(0),
    issueNumber: integer('issue_number'),
    error: text('error'),
    /** Set while a send is in flight (cleared when it ends), so nothing else sends the same report or counts its slot twice. */
    attemptingAt: ts('attempting_at'),
    createdAt: createdAt(),
    sentAt: ts('sent_at'),
  },
  (t) => [index('feedback_report_person_idx').on(t.personId, t.createdAt), index('feedback_report_status_idx').on(t.status)],
);
