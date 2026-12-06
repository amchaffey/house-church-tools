import type {
  CapabilityInput,
  CapabilityOutput,
  EventEnvelope,
  GrantRule,
  MeetingSummary,
  MultiCapabilityName,
  PageItem,
  PagePublish,
  PageViewer,
  Ref,
  SingleCapabilityName,
} from '@hct/contracts';
import type { PgDatabase } from 'drizzle-orm/pg-core';

/** A drizzle database or transaction handle (node-postgres or PGlite). */
export type Db = PgDatabase<any, any, any>;

export type ReleaseMode = 'develop' | 'test' | 'live';

/* ---------------- identity ---------------- */

export interface ContextUser {
  /** Better Auth user id */
  id: string;
  personId: string;
  communityId: string;
  name: string;
  email: string;
  /** Named by DEVELOPER_EMAIL. Not a grant. */
  isDeveloper: boolean;
}

/** A verified signed action link (see ctx.links). */
export interface VerifiedLink {
  module: string;
  action: string;
  personId: string;
  /** The item it is about, e.g. a meeting id. */
  item: string | null;
  data: Record<string, unknown> | null;
}

/* ---------------- directory ---------------- */

export interface Person {
  id: string;
  communityId: string | null;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  birthday: string | null;
  gender: string | null;
  status: string;
  custom: Record<string, unknown>;
  archivedAt: Date | null;
}

export type PersonInput = Partial<Omit<Person, 'id' | 'communityId' | 'archivedAt'>> & {
  firstName: string;
  lastName: string;
};

export interface HouseholdMember {
  personId: string;
  role: 'adult' | 'child';
}
export interface Household {
  id: string;
  name: string;
  address: string | null;
  members: HouseholdMember[];
}

export interface FieldDef {
  id: string;
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'boolean' | 'select' | 'multiselect' | 'person';
  options: string[];
  showInDirectory: boolean;
  visibleTo: 'everyone' | 'leaders' | 'admins';
  position: number;
}

/** A group as people see it (designation or permission group). `everyone` is listed only on request. */
export interface DirectoryGroup {
  id: string;
  name: string;
  kind: 'everyone' | 'admins' | 'leaders' | 'custom';
  memberIds: string[];
}

export interface StatusItem {
  key: string;
  label: string;
}

export interface PeopleQuery {
  search?: string;
  /** One status key. Without it, people with status `not_attending` are left out (member lists and pickers). */
  status?: string;
  /** Also return people whose status is `not_attending` (when no `status` is given). */
  includeNotAttending?: boolean;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

/** Directory, always scoped to the current community. */
export interface DirectoryService {
  getPerson(id: string): Promise<Person | null>;
  getPeople(ids: string[]): Promise<Person[]>;
  listPeople(query?: PeopleQuery): Promise<Person[]>;
  /** Name/email prefix search for pickers. Archived people excluded. */
  searchPeople(q: string, limit?: number): Promise<Person[]>;
  getHousehold(id: string): Promise<Household | null>;
  householdOfPerson(personId: string): Promise<Household | null>;
  listHouseholds(): Promise<Household[]>;
  listFieldDefs(): Promise<FieldDef[]>;
  /** Editable person statuses (Member, Visitor, Not attending, ...), in order. Archived ones are left out. */
  listStatuses(): Promise<StatusItem[]>;
  /** Admins, Leaders and custom groups with their member ids. The automatic Everyone group is listed only with `includeEveryone` (its memberIds are then empty; use groupMembers). */
  listGroups(opts?: { includeEveryone?: boolean }): Promise<DirectoryGroup[]>;
  /** Active (not archived) people in the given groups of this house church. The Everyone group means every active person. */
  groupMembers(groupIds: string[]): Promise<string[]>;
  /** A person's group ids in this house church, including the automatic Everyone group. */
  groupsOf(personId: string): Promise<string[]>;
  displayName(person: Pick<Person, 'firstName' | 'lastName'>): string;
  /* Writes: for the People module (check permissions in your own procedure first). */
  createPerson(input: PersonInput): Promise<Person>;
  updatePerson(id: string, patch: Partial<PersonInput>): Promise<Person>;
  archivePerson(id: string, archived: boolean): Promise<void>;
  /** True when any house church (or the reserved list) already holds this email. Only a boolean: nothing about who. */
  emailInUse(email: string | null | undefined): Promise<boolean>;
  createHousehold(input: { name: string; address?: string | null; members?: HouseholdMember[] }): Promise<Household>;
  updateHousehold(id: string, patch: { name?: string; address?: string | null; members?: HouseholdMember[] }): Promise<Household>;
}

export type NoteVisibility = 'private' | 'leaders' | 'community';
export interface Note {
  id: string;
  personId: string;
  authorId: string | null;
  body: string;
  visibility: NoteVisibility;
  source: Ref | null;
  createdAt: Date;
}

/** Notes about people. Visibility is enforced here: Private = author only, Leaders = holders of `core.notes.leaders`, House church (`community`) = everyone in the house church. */
export interface NotesService {
  add(input: { personId: string; body: string; visibility?: NoteVisibility; source?: Ref }): Promise<Note>;
  /** Only the notes the current user may see, newest first. */
  listFor(personId: string): Promise<Note[]>;
  update(id: string, patch: { body?: string; visibility?: NoteVisibility }): Promise<Note>;
  remove(id: string): Promise<void>;
}

/* ---------------- meetings ---------------- */

export interface MeetingPatch {
  title?: string | null;
  location?: string | null;
  note?: string | null;
  kind?: string;
  startsAt?: Date;
  endsAt?: Date;
}

export interface MeetingsService {
  get(id: string): Promise<MeetingSummary | null>;
  list(opts?: { from?: Date; to?: Date; includeCancelled?: boolean; limit?: number }): Promise<MeetingSummary[]>;
  /** The next not-yet-started, not-cancelled meeting. */
  next(): Promise<MeetingSummary | null>;
  update(id: string, patch: MeetingPatch): Promise<MeetingSummary>;
  /** Cancels and (unless notify: false) emails everyone via the `meetings.cancelled` email. */
  cancel(id: string, opts?: { note?: string; notify?: boolean }): Promise<MeetingSummary>;
  uncancel(id: string): Promise<MeetingSummary>;
  /** Editable list of meeting kinds (regular, prayer, game, ...). */
  kinds(): Promise<{ key: string; label: string }[]>;
}

/* ---------------- notify / links / settings / jobs ---------------- */

export type Recipient = { personId: string } | { email: string; name?: string };

export interface SendResult {
  to: string;
  /** sent | held (Develop mode) | console (no SMTP) | disabled (switched off in Admin) | skipped (no email) | failed */
  status: 'sent' | 'held' | 'console' | 'disabled' | 'skipped' | 'failed';
  /** For `failed`: the mail server's error message. */
  error?: string;
}

export interface NotifyService {
  /**
   * Send a registered email (`emails: [...]` in your manifest). `templateKey` is the full key
   * (`<module>.<name>`). Release mode, per-email switch, SMTP fallback and the dev outbox are
   * applied for you. Props are validated with the template's Zod schema.
   */
  send(templateKey: string, to: Recipient | Recipient[], props?: unknown): Promise<SendResult[]>;
}

export interface LinksService {
  /**
   * Create a signed single-purpose link for one person and one action on one item.
   * It never expires and is not a login. The URL opens `/a/<token>` in the app, whose page
   * (your `linkPages[action]` component) confirms and then POSTs to your API.
   */
  create(input: { action: string; personId: string; item?: string; data?: Record<string, unknown> }): { token: string; url: string };
  /** Verify a token string. Returns null when forged/garbled. Pass `action` to also require it. */
  verify(token: string, expect?: { action?: string }): VerifiedLink | null;
}

export interface SettingsService {
  /** This module's settings for the current community, parsed with the manifest's Zod schema (defaults applied). */
  get<T = Record<string, unknown>>(): Promise<T>;
  /** Replace the settings (validated). */
  set<T = Record<string, unknown>>(value: T): Promise<T>;
}

export interface JobsService {
  /** Queue a one-off task for one of this module's jobs with retries (pg-boss). The job's `sweep` is called with `now`; use `data` via ctx only for hints. Prefer sweeps. */
  enqueue(jobKey: string, opts?: { startAfterSeconds?: number }): Promise<void>;
}

export interface EventsService {
  /** Publish a committed fact inside your transaction. Delivered at-least-once to `on` handlers. */
  publish(tx: Db, type: string, payload: unknown, actor?: Ref): Promise<void>;
}

export interface OutboxService {
  /**
   * Record a side effect your module would have performed, instead of performing it (the Dev outbox, visible to the developer).
   * Use it when `ctx.release.mode === 'develop'`: e.g. hold a Google Calendar write
   * (`await ctx.outbox.hold('calendar', { subject: 'Create event', ... })`) and return. `payload` is stored as-is (JSON).
   */
  hold(kind: 'job' | 'calendar', payload: { subject?: string } & Record<string, unknown>): Promise<void>;
}

/** The kernel services that read and write core tables, bound to a transaction you opened with `ctx.tx` (see `ctx.inTx`). */
export interface TxServices {
  directory: DirectoryService;
  meetings: MeetingsService;
  notes: NotesService;
  settings: SettingsService;
}

export interface CapabilitiesService {
  /** Single-provider capability. Returns null when no provider is available (degrade silently). */
  call<N extends SingleCapabilityName>(name: N, input: CapabilityInput<N>): Promise<CapabilityOutput<N> | null>;
  /** Multi-provider capability: contributions of every available provider, concatenated. */
  callAll<N extends MultiCapabilityName>(name: N, input: CapabilityInput<N>): Promise<CapabilityOutput<N>>;
}

/* ---------------- house church page ---------------- */

/**
 * Buttons your tool puts on the house church page (`/<slug>`). The kernel decides who sees them: every item is members only until a
 * house church admin switches your tool to Anyone, and an item is live only while your tool is visible in the house church (switched on,
 * and Live unless the viewer is the developer), `until` has not passed and its `meetingId` meeting has not ended. Expired items are swept.
 */
export interface PageService {
  /** Add or update (by `key`) one of your items. Idempotent: safe to call from sweeps and on every relevant change. */
  publish(item: PagePublish): Promise<void>;
  /** Remove one of your items by key. No error when it is not there. */
  unpublish(key: string): Promise<void>;
  /** Your items in this house church, expired or not live yet included. */
  list(): Promise<PageItem[]>;
}

/** Result of resolving a page procedure's `{ slug, itemId }` (used by `api.page`). */
export interface PageResolution {
  ctx: ModuleContext;
  item: PageItem;
  viewer: PageViewer;
}

/** Used by `api.page`: loads the house church and item by slug, works out who is looking, and checks they may. Throws NOT_FOUND / UNAUTHORIZED / TOO_MANY_REQUESTS. */
export interface PageAccess {
  resolve(input: { slug: string; itemId: string }, expect: { kind: string; write: boolean; guest: boolean }): Promise<PageResolution>;
}

/* ---------------- the context ---------------- */

export interface TxOptions {
  /** Read across house churches. Only allowed when the manifest declares `tenancy: { crossCommunityRead: true }`. */
  crossCommunity?: boolean;
  /** Update shared rows owned by other house churches (RLS: only where the table's shared flag is true). Needs `tenancy.crossCommunityUpdate`. */
  crossCommunityUpdate?: boolean;
  /** Church admin only (the kernel refuses otherwise): may also unshare other house churches' rows. Needs `tenancy.crossCommunityUpdate`. */
  churchAdmin?: boolean;
}

/**
 * Passed to every oRPC procedure (as `context`), capability provider, job and event handler.
 * `user` is null in jobs, event handlers and signed-link requests.
 */
export interface ModuleContext {
  moduleId: string;
  communityId: string;
  user: ContextUser | null;
  link: VerifiedLink | null;
  /** Run queries in a transaction scoped to the community (sets `app.community_id` for RLS). */
  tx<T>(fn: (tx: Db) => Promise<T>, opts?: TxOptions): Promise<T>;
  /** Does the current user hold `permission` (for all scopes, or the given scope)? False when there is no user. */
  can(permission: string, scope?: string): Promise<boolean>;
  /** Holds it for at least one scope (for showing UI). */
  canAny(permission: string): Promise<boolean>;
  /** Throws FORBIDDEN unless can(). */
  assertCan(permission: string, scope?: string): Promise<void>;
  /** This module's release mode right now: 'develop' (hold side effects), 'test' (real, but emails only reach the developer) or 'live'. */
  release: { mode: ReleaseMode };
  /** Hold a side effect in the Dev outbox (see OutboxService). */
  outbox: OutboxService;
  /**
   * The same `directory`, `meetings`, `notes` and `settings` services, but running inside `tx` (from `ctx.tx`), so your rows and the
   * kernel's rows commit or roll back together, under the same row level security setting. The plain `ctx.directory` etc. use their own
   * connection and are not part of your transaction.
   */
  inTx(tx: Db): TxServices;
  /** Check a permission for some other person (e.g. who may be notified). */
  personCan(personId: string, permission: string, scope?: string): Promise<boolean>;
  capabilities: CapabilitiesService;
  notify: NotifyService;
  settings: SettingsService;
  meetings: MeetingsService;
  directory: DirectoryService;
  notes: NotesService;
  links: LinksService;
  /** Publish buttons to the house church page. */
  page: PageService;
  /** Internal: what `api.page` uses to resolve the viewer. Modules never call it. */
  pageAccess: PageAccess;
  /** Set only on the stand-in context a request gets when it is not a signed-in member of an available tool (page procedures still work). Internal. */
  pageOnly?: boolean;
  jobs: JobsService;
  events: EventsService;
  /** The house church: name, IANA time zone (e.g. 'America/Chicago') and the address of its page (`/<pageSlug>`). */
  community(): Promise<{ id: string; name: string; timezone: string; pageSlug: string }>;
  now(): Date;
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void };
}

export type AuthedContext = ModuleContext & { user: ContextUser };
export type LinkContext = ModuleContext & { link: VerifiedLink };
/** Context of a page procedure (`api.page`): the house church's context plus who is looking and which item. */
export type PageContext = ModuleContext & { viewer: PageViewer; item: PageItem };

export type { EventEnvelope, GrantRule };
