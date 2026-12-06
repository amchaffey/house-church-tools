# Module guide

Everything you need to build one tool (module) without reading the kernel. A complete reference module is in
`docs/example-module/hello` (copy it). Design background: `docs/ARCHITECTURE.md` and the specs in project files.

## 0. The 10 rules

1. A module imports only `@hct/kernel-sdk`, `@hct/contracts`, `@hct/ui`, npm packages and its own files. Never another
   module, never `@hct/kernel`, never `apps/*`. `bun run lint` (dependency-cruiser) fails on it.
2. Your tables live in your own Postgres schema and every table has `community_id` (use the helper, section 3).
3. Foreign keys may point only at kernel tables (`person`, `meeting`, `community` via the helpers). Links to other
   modules' records are `Ref`s (`{ type, id }`) resolved through `refs.resolve`.
4. All data access goes through `ctx.tx(...)` (sets the house church for row level security). Never use another
   house church's id; never read core tables directly (use `ctx.directory`, `ctx.meetings`, `ctx.notes`).
5. Every procedure declares its permission (`api.can('x.y')`). The client only hides controls; the server enforces.
6. Scheduled work is an idempotent **sweep** (section 11), never "run at 9:00 exactly". The app sleeps.
7. Sensitive data (`sensitive: true` sections) never goes into email or export.
8. Do NOT generate or commit migration files (section 4). Do NOT edit other modules' lines in the module lists.
9. Layout rule: only the dashboard has the stained-glass backdrop. Tool pages use the plain background, a
   tool-owned sidebar (or none), and there is no global tool rail (section 13).
10. Plain words in UI copy: "select" (never "tap"/"click"), "meeting" (never "gathering"), sentence case.

## 1. Folder layout and package.json

```
modules/<id>/
  package.json          name @hct/module-<id>
  server/index.ts       default export = defineModule({...})
  server/schema.ts      Drizzle tables (schema <id>)
  server/router.ts      oRPC router
  server/emails.tsx     email templates (React Email), if any
  ui/index.tsx          default export = defineModuleUi({...})
  shared/index.ts       Zod schemas shared by server and ui (settings, inputs)
  tests/*.test.ts       Vitest
```

`<id>` is lower-case kebab (`ministry-map`). It is the URL segment (`/ministry-map/...`), the API prefix
(`/api/ministry-map`) and, with `-` replaced by `_`, the Postgres schema (`ministry_map`).

```json
{
  "name": "@hct/module-<id>",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { "./server": "./server/index.ts", "./ui": "./ui/index.tsx", "./shared": "./shared/index.ts" },
  "dependencies": {
    "@hct/contracts": "workspace:*",
    "@hct/kernel-sdk": "workspace:*",
    "@hct/ui": "workspace:*",
    "drizzle-orm": "0.45.4",
    "lucide-react": "1.86.0",
    "react": "19.3.1",
    "zod": "4.6.7"
  }
}
```

Run `bun install` at the repo root after adding the folder. Versions are pinned (no `^`). New npm deps are fine
(free/OSS only); add them to your package.json with an exact version.

## 2. Local setup (your own database, named after your module)

```bash
bash scripts/dev-db.sh <id>                       # starts Postgres on :5432 (once), creates database <id>
cp .env.example .env                              # then set DATABASE_URL=postgres://postgres@localhost:5432/<id>
bun run db:push                                   # creates schemas + tables for core and your module
bun run seed                                      # one church, one house church, groups, dev login
bun run dev                                       # server :3000 + web :5173 (open http://localhost:5173)
```

Dev login (seed, dev only, refused in production): **dev@example.com / devpassword123**. That person is the
developer (`DEVELOPER_EMAIL=dev@example.com` in `.env.example`), holds `*` in the house church and `church.admin`.
Other people: insert a `core.person` row with an email, then call `accounts.invite`, or use the Admin screens when they exist.
The invite link is printed in the server console (no SMTP locally; every email is printed and stored in the outbox).

`bun run seed` is idempotent and switches on every registered module for the dev house church: re-run it after
registering your module (section 5).

## 3. The manifest and the database

```ts
// server/index.ts
import { defineModule } from '@hct/kernel-sdk';
export default defineModule({
  id: 'prayer',
  permissions: {
    // keys MUST start with '<id>.'; '<id>.access' is required
    'prayer.access': { label: 'Use Prayer' }, // label = plain words shown in Admin
    'prayer.request.manage': { label: "Edit and answer anyone's requests" },
    'prayer.schedule.manage': { label: 'Coordinate a schedule', scoped: true }, // grants may carry a scope key
  },
  db: tables, // `import * as tables from './schema.ts'`
  defaultGrants: { everyone: ['prayer.access'], leaders: [] }, // granted once per house church, first time it sees the module
  provides: { 'profile.summary': prayerSummary }, // section 8
  on: { 'square.launched': handleLaunched }, // events (none needed in the first release)
  api: router, // oRPC router, mounted at /api/prayer
  jobs: [sendDueReminders], // idempotent sweeps (section 11)
  emails: [reminderEmail], // registered with Notify (section 10)
  settings: PrayerSettings, // Zod schema: give EVERY field a default
  tenancy: 'community', // default; Songbook only: { kind: 'community', crossCommunityRead: true }
  // ui: ...   accepted and ignored by the server; the web app imports your ui/index.tsx directly
});
```

The kernel validates at boot: id format, permission prefixes, `<id>.access` declared, tables in your schema, capability
names exist in `@hct/contracts`, email keys prefixed. A mistake stops the server with a clear message.

### Tables

```ts
// server/schema.ts
import { moduleDb } from '@hct/kernel-sdk/db';
import { text, boolean, timestamp } from 'drizzle-orm/pg-core';

const { schema, table, id, communityId, personId, meetingId, createdAt } = moduleDb('prayer');
export { schema }; // REQUIRED: drizzle-kit drops the schema on the next push if it is not exported

export const request = table(
  'request',
  {
    id: id(), // uuidv7 primary key (generated in app code)
    communityId: communityId(), // REQUIRED on every table made with table(): NOT NULL -> core.community, cascade
    personId: personId(), // -> core.person, cascades on hard delete. personId('prayed_by') for a 2nd one
    meetingId: meetingId(), // optional: NOT NULL -> core.meeting, cascade
    text: text('text').notNull(),
    answered: boolean('answered').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    /* extra indexes/uniques here */
  ],
);
```

`table()` creates the table in schema `prayer`, enables row level security and adds the policy
`community_id = current_setting('app.community_id')`. Policies are repaired after `db:push` by `scripts/db-push.ts`
(a drizzle-kit push bug drops policy expressions); table owner is `FORCE`d. Superusers bypass RLS (local dev as
`postgres`); production connects as a non-superuser. RLS is a backstop: always filter by the context's community in
your own queries too (the transaction already scopes it; core `ctx.directory` etc. are scoped for you).

- Use `meetingId()` only when you need a meeting link (add `.$defaultFn`-free nullable variants with plain drizzle columns if needed).
- For a table with no community column (very rare) use `schema.table(...)` directly; it gets no RLS.
- Cross-community reads (Songbook shared songs): `moduleDb('songbook', { crossCommunityRead: { column: 'shared' } })`, manifest
  `tenancy: { kind: 'community', crossCommunityRead: true }`, and read with `ctx.tx(fn, { crossCommunity: true })`. Cross-house-church UPDATE of a
  shared flag column: `moduleDb(id, { crossCommunityUpdate: { column: 'shared' } })`, manifest `crossCommunityUpdate: true`, and
  `ctx.tx(fn, { crossCommunityUpdate: true })` (rows where the flag is true only); `{ churchAdmin: true }` (kernel allows church admins only) may also clear it.
  Open cross transactions only where needed. Also filter by owner-or-shared in your own queries: the read policy is broad
  (SELECT only; writes stay scoped).
- Never import another module's tables. Never create a foreign key to another module's schema.

Query inside a transaction:

```ts
const rows = await ctx.tx((tx) => tx.select().from(request).where(eq(request.personId, id)));
```

Re-exported drizzle operators: `import { and, eq, desc, inArray, sql, ... } from '@hct/kernel-sdk/db'`.

## 4. Migrations: do NOT generate them

Module branches are built in parallel; migration files would collide. So:

- Work with `bun run db:push` against **your own local database** (named after your module). It syncs the schema
  directly; it is dev-only and uses `--force` (no prompts).
- **Never commit anything in `migrations/`.** Never run `db:generate` or `db:migrate`.
- After all modules are merged, the integrator runs `bun run db:generate` once to create the single migration
  history, and production runs `db:migrate` on startup.
- Renaming/dropping columns while developing: just change the schema and re-run `db:push` (or recreate your
  database: `dropdb`/`createdb` via `scripts/dev-db.sh`).

**Kernel baseline.** `migrations/` already holds the baseline for the kernel (`core`) schema, generated by the kernel branch. Module
branches still never add migration files; the integrator regenerates once after the merge. Production connects as the restricted
role `hct_app` (NOSUPERUSER, NOBYPASSRLS), so RLS really applies there; local dev connects as `postgres`, which bypasses RLS: always
filter by `context.communityId` in your queries too, and use `testDatabase(url, { nonSuperuser: true })` in tests to see RLS enforced.

## 5. Register the module (two lines in two files)

Both files are pre-seeded with commented lines for all ten modules. **Uncomment only your own two lines** in each:

- `apps/server/src/modules.ts`: `import prayer from '@hct/module-prayer/server';` and `prayer,` in the array.
- `apps/web/src/modules.ts`: `import prayer from '@hct/module-prayer/ui';` and `{ id: 'prayer', ui: prayer },`.

Then `bun install`, `bun run db:push`, `bun run seed` (enables the module in the dev house church).

**Release.** A module with no `module_release` row is in **Develop**: visible only to the developer (the dev login),
emails go to the Dev outbox instead of being sent, and **sweeps are held (not run)**. Open
Developer (account menu) and set your module to **Test** to run sweeps for real (emails then go only to the developer;
with no SMTP they are printed). A module also needs a `community_module` row (the seed makes them) and `<id>.access`.
People and Admin are always live.

## 6. API: oRPC router, permissions, client

```ts
// server/router.ts
import { api } from '@hct/kernel-sdk';
export const router = {
  list: api.can('prayer.access').handler(async ({ context }) => {
    return context.tx((tx) => tx.select().from(request));            // context = ModuleContext (section 14)
  }),
  add: api.can('prayer.access').input(AddRequest).handler(async ({ context, input }) => {
    const [row] = await context.tx((tx) => tx.insert(request)
      .values({ communityId: context.communityId, personId: context.user.personId, text: input.text }).returning());
    return row!;
  }),
  answer: api.can('prayer.request.manage').input(z.object({ id: z.string() })).handler(...),
  // scoped permission: user needs it for this schedule (or unscoped)
  assign: api.can('scheduling.schedule.manage', { scope: (i) => i.scheduleKey }).input(...).handler(...),
};
```

Builders: `api.can(permission, { scope? })` (signed in + permission), `api.authed` (signed in), `api.link(action)` (a signed
email link; no session, `context.link` is set), `api.page(kind, opts)` (a house church page bubble, section 9b), `api.base` (no checks). Throw `ORPCError` (`import { ORPCError } from '@hct/kernel-sdk'`)
for expected errors (`NOT_FOUND`, `BAD_REQUEST`, ...). Inputs are Zod 4 schemas; put shared ones in `shared/index.ts`.
The kernel already refuses requests when your module is not visible to the user (release/switch/`<id>.access`).

**Scoped permissions: ordering.** In `api.can(p, { scope })` the permission check runs BEFORE `.input()` validation, so `scope`
gets the raw, unvalidated input. Read it defensively (`(i) => i?.scheduleKey`); if it throws the request is refused (FORBIDDEN). When the real
scope depends on a stored record, re-check inside the handler: `await context.assertCan(p, record.scheduleKey)`.

**Permission semantics.** `can(p)` = holds `p` for all scopes. `can(p, scope)` = holds it unscoped or scoped to that
scope. `canAny(p)` = holds it for at least one scope (for showing UI). `*` (Admins) covers everything except
`church.admin`. Visibility rules ("only the disciple-maker sees this") are yours to enforce, in every procedure and
in `profile.summary`; no permission, not even `*`, should reveal Pipeline/Square records.

**Client (typed):**

```tsx
// ui/index.tsx
import { createModuleApi, useQuery, useMutation, useQueryClient } from '@hct/kernel-sdk/client';
import type { router } from '../server/router.ts'; // type-only import of your own router
const { client, orpc } = createModuleApi<typeof router>('prayer');
const list = useQuery(orpc.list.queryOptions()); // TanStack Query via @orpc/tanstack-query
const add = useMutation({ ...orpc.add.mutationOptions(), onSuccess: () => qc.invalidateQueries({ queryKey: orpc.list.key() }) });
await client.answer({ id }); // or call directly
```

Dates survive the wire as `Date` objects. Reversible actions run immediately with an Undo toast
(`toast('Removed', { action: { label: 'Undo', onClick } })`); confirm dialogs only for irreversible ones.

## 7. UI manifest: tile, routes, sidebar, slots

```tsx
import { defineModuleUi } from '@hct/kernel-sdk/client';
import { HeartHandshake } from 'lucide-react';

export default defineModuleUi({
  tile: { hue: 'gold', icon: HeartHandshake, label: 'Prayer', Status: () => <>3 open requests</> }, // Status = your own live line
  routes: [
    { path: '/', component: Home }, // /prayer
    { path: '/people/$personId', component: PersonPage }, // /prayer/people/<id>; read with useParams()
    { path: '/settings', component: Settings, permission: 'prayer.manage' }, // extra permission, else "Not available"
  ],
  sidebar: [
    // tool-owned; omit for no sidebar
    { key: 'home', label: 'Requests', to: '/prayer', icon: List, exact: true },
    { key: 'settings', label: 'Settings', to: '/prayer/settings' },
  ],
  // sidebar can also be a hook returning items: sidebar: () => { const q = useQuery(...); return [...] }
  slots: { 'person.actions': AddPrayerRequest }, // section 9
  linkPages: { pause: PausePage }, // signed email link landing pages (section 10)
});
```

- The shell composes your routes under `/<id>`, renders the top bar (logo, back arrow, 28px ToolIcon, tool name,
  account menu) and wraps your pages in `ToolLayout` with your sidebar. You render `PageHeader` and content.
- Routes of a module that is not available to the user answer "Not available to you" (shell-enforced).
- Hooks (`@hct/kernel-sdk/client`): `useMe()` (user, grants, available modules), `useCan()` -> `{ can(permission, scope?), canAny(permission) }`,
  `usePermissions()`, `useAvailableModules()`, `useParams()`, `useSearch()`, `Link`, `useNavigate()`, `useQuery`, `useMutation`,
  `useQueryClient`, `useCapability(name, input)`, `<Slot name props />`, `createModuleApi`.
- Use `Link` from the sdk (or `UiLink` from `@hct/ui`) with absolute paths (`/prayer/...`) for client-side navigation.
- Sidebar items show as tabs under the header on phones; every screen works at 360px; touch targets >= 44px.

## 8. Capabilities (asking other modules, safely)

All cross-module calls are typed Zod contracts in `packages/contracts/src/capabilities.ts`. Existing:

| Name                    | Kind   | Input -> output                                                                                          |
| ----------------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| `profile.summary`       | multi  | `{personId, viewerId, context:'profile'\|'prayer'}` -> `Section[]` (`{module,title,items,sensitive}`)    |
| `meeting.fragments`     | multi  | `{meetingIds}` -> `{meetingId,key,label,text,href?,order}[]`                                             |
| `meeting.assignments`   | single | `{meetingId}` -> `{scheduleKey,slot,assignee:Ref}[]`                                                     |
| `meeting.attendees`     | single | `{meetingId}` -> `{person:Ref,guests?}[]`                                                                |
| `relations.disciplesOf` | single | `{makerPersonId}` -> `{person:Ref,via:'dgroup'\|'map'}[]`                                                |
| `refs.resolve`          | multi  | `{refs:Ref[]}` -> `{ref,label,href?,deleted?}[]` (each provider returns only refs it owns)               |
| `calendar.events`       | multi  | `{range:{from,to}}` -> `{key,title,starts_at,ends_at,location,description?,attendeeEmails?,cancelled}[]` |

**Provide** (manifest): `provides: { 'meeting.fragments': async ({ meetingIds }, ctx) => [...] }`. Input and output are
parsed with the contract on every call; a failing provider is logged and skipped (multi) so one broken module never
breaks a page. Apply your own viewer rules (`profile.summary` receives `viewerId`; return `[]` for `'prayer'` if the
data must not appear there; mark `sensitive: true` for anything that stays in the app).

**Consume (server):**

```ts
const sections = await ctx.capabilities.callAll('profile.summary', { personId, viewerId, context: 'prayer' }); // multi: concatenated
const assignments = await ctx.capabilities.call('meeting.assignments', { meetingId }); // single: null if nobody provides it
```

Degrade silently when `null`/empty (Pipeline works without Square). Only modules that are available (Live, or Test/Develop
for the developer, and switched on in the house church) contribute.

**Consume (client):** `const q = useCapability('meeting.fragments', { meetingIds })` returns a TanStack query. Only contracts
with `client: true` are callable from the browser, and `viewerId` is overwritten with the signed-in person.

**Add a capability:** append an entry in `packages/contracts/src/capabilities.ts` (Zod input/output, `multi`, `client`) in its
own small commit, then provide/consume it. Breaking changes update every consumer in the same commit.

## 9. Slots (putting UI inside other modules' screens)

Contracts in `packages/contracts/src/slots.ts`: `person.actions` (`{person: Ref, source?: Ref}`),
`pipeline.focus.added.followups` (`{person, focus, label, mode:'added'|'detail'}`).

- **Provide**: `defineModuleUi({ slots: { 'person.actions': ({ person, source }) => <Button>+ Prayer request</Button> } })`.
  One component per slot per module; typed from the contract.
- **Render**: `<Slot name="person.actions" props={{ person: personRef(id), source }} />` (`personRef`, `ref`, `meetingRef` from
  `@hct/kernel-sdk`). Contributions from modules that are not visible to the user or lack `<id>.access` never render.
- **Add a slot**: append a Zod props schema to `slots.ts`.

## 9b. The house church page (buttons on `/<slug>`)

Every house church has one public link, `/<slug>`: a phone-first page of buttons. Tools publish buttons through the kernel; the kernel decides who sees them.

```ts
// server: publish from a sweep and on relevant changes (idempotent, upsert by key)
await ctx.page.publish({ key: 'set:' + id, kind: 'set', ref: ref('songbook.set', id), title, subtitle, section: 'week', meetingId, until });
await ctx.page.unpublish('set:' + id);
const mine = await ctx.page.list(); // this tool's items in this house church
```

- `section` is `'week'` (this week) or `'always'`. `meetingId` ends the item when that meeting ends; `until` ends it at a time. The kernel sweeps expired items.
- There is no visibility argument. **Everything is members only** until a house church admin switches the tool to Anyone (the built-in Landing Page tool on the dashboard; one switch per tool id). An item is live only while the tool is switched on for the house church and Live (the developer also sees Develop and Test). Members = signed in AND in this house church.
- A button opens the bubble `/<slug>/<itemId>`, your `pageItems[kind].Page`. Its server calls use `api.page(kind, opts)`:

```ts
import { api, PageInput } from '@hct/kernel-sdk';
export const router = {
  // input always carries { slug, itemId } (PageInput); the kernel loads the item, works out the viewer and refuses visitors on Members items
  get: api.page('set').input(PageInput).handler(async ({ context }) => {
    context.viewer; // { personId: string | null, via: 'session' | 'token' | 'anon', member: boolean }
    context.item;   // the published item (ref, title, ...)
    return ...;     // context is also a ModuleContext for that house church: context.tx, context.directory ...
  }),
  rsvp: api.page('dinner', { write: true }).input(PageInput.extend({ answer: z.enum(['yes', 'no']) })).handler(...), // needs viewer.personId
  claim: api.page('dinner', { write: true, guest: true }).input(...).handler(...), // anonymous allowed (when the item is Anyone), 20 writes per IP per 10 min
};
```

A viewer is the signed-in session, else a signed link in header `x-link-token` (`ctx.links.create({ action, personId, item })` where `item` is the page item id or its `ref.id`; the token opens only that item, never a Members item of another), else anonymous. A person of another house church is anonymous here. Never trust ids in the input beyond `{ slug, itemId }`; check `viewer.member` yourself for what guests may see (e.g. do not send copyrighted text to non-members).

- UI: `defineModuleUi({ pageItems: { set: { Page: SetPage, Status: SetStatus } } })`. Both get `{ item, slug, viewer, linkToken? }`; `Status` renders the button's second line live (falls back to `item.subtitle`). Call your page procedures with `createModuleApi`, passing `{ slug, itemId: item.id }`; the link token from `?t=` is already sent with every call.
- Tests: `fakeContext({ page: { viewer, item: { kind: 'set' } } })` then `call(router.get, { slug: 'x', itemId: 'y' }, { context: ctx })`; `ctx.page` is in memory.

## 10. Settings, Notify, emails, signed links

**Settings** (one Zod-validated row per module per house church; give every field a default so `{}` parses):

```ts
export const PrayerSettings = z.object({ defaultPeoplePerEmail: z.number().default(3) });
const s = await ctx.settings.get<z.infer<typeof PrayerSettings>>();
await ctx.settings.set({ ...s, defaultPeoplePerEmail: 5 }); // validated; expose through your own admin procedure
```

**Emails** are registered in the manifest; Admin › Emails lists them with an on/off switch and editable timing, subject and opening line.

```tsx
// server/emails.tsx
import { defineEmail } from '@hct/kernel-sdk';
import { EmailShell, EmailText, EmailButton } from '@hct/kernel-sdk/email';
export const reminderEmail = defineEmail({
  key: 'prayer.reminder', // '<id>.<name>'
  name: 'Prayer reminder',
  trigger: "Each user's own schedule",
  defaultTiming: 'Per user',
  subject: 'Prayer for {first_name}', // {placeholders}: first_name, community_name, plus string/number props
  opening: 'Hi {first_name}, here are the people on your list.',
  variables: ['first_name'],
  props: z.object({ url: z.string() }), // parsed on every send
  render: ({ props, opening, community }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <EmailButton href={props.url}>Open Prayer</EmailButton>
    </EmailShell>
  ),
});
// send:
await ctx.notify.send('prayer.reminder', { personId }, { url }); // or [{personId}, {email, name}]
```

A module may send only its own `<id>.*` emails plus `meetings.cancelled`; anything else throws. Recipients (`{ personId }`) from another
house church are skipped. The stricter of YOUR module's release mode and the template owner's applies (a Develop module holding a
`meetings.cancelled` send is held). Notify applies for you: release mode (Develop -> Dev outbox, Test -> only the developer, Live -> real), the Admin switch,
SMTP-missing fallback (console + outbox), plain-text part. Never put `sensitive` data in an email. No tracking pixels.
Copy: 600px column, one main button, "select" not "tap".

**Signed action links** (RSVP, availability, "can't make it", pause reminders): one person, one action, one item. They never expire
and are not a login. The write happens by POST from a confirm page, never on GET (mail scanners prefetch).

```ts
const { url } = ctx.links.create({ action: 'rsvp', personId, item: meetingId }); // -> https://app/a/<token>; put in the email
```

```tsx
// ui: landing page for /a/<token>. Props: { token, link: { module, action, item, data, person:{id,name} } }
defineModuleUi({ linkPages: { rsvp: RsvpPage } }); // RsvpPage calls your API with the token automatically (header x-hct-link)
```

```ts
// server: a procedure usable only with that link (no session)
rsvp: api.link('rsvp').input(z.object({ adults: z.number() })).handler(async ({ context, input }) => {
  const { personId, item } = context.link;            // verified; ignore any ids in the input
  ...
})
```

The page runs outside the signed-in shell: do not use `useMe()` there. If the item is in the past, the page should link to the
app instead of changing anything. Links work for modules in Test or Live (not Develop), for active people in active house churches. A valid `x-hct-link` for your module is always
honoured: `ctx.link` is set, and `ctx.user` is also set when the signed-in user is in the same house church. Links are signed with a key derived
from `APP_SECRET`.

## 11. Jobs: idempotent sweeps (the app sleeps)

Production is one Fly machine that stops when idle. There are no exact-minute timers. The kernel runs **every module's sweeps
on startup and on an hourly wake-up** (`POST /internal/wake` with the `x-wake-secret` header, called by a tiny scheduled machine),
once per house church where the module is enabled (and not in Develop). Each time a sweep must find what is due and not yet done.

```ts
import { defineJob } from '@hct/kernel-sdk';
export const sendDueReminders = defineJob({
  key: 'send-due-reminders',
  sweep: async (ctx, now) => {
    // 1) find due work from `now` (e.g. meetings starting within 4 days with no RSVP email recorded)
    // 2) do it
    // 3) RECORD it in your table in the same transaction, so a second run does nothing
  },
});
```

- Never assume a sweep runs at a particular time or only once; never use `setInterval`/cron. Decide "due" from `now` and your own records.
- `ctx.user` is null in sweeps; use `ctx.directory` / your tables. `ctx.jobs.enqueue('key')` queues a one-off run of a sweep with retries (pg-boss).
- Develop mode holds sweeps (a "held" row in the Dev outbox); Test runs them.

## 12. Events (only if you truly need them)

`await ctx.events.publish(tx, 'square.launched', payload)` inside your transaction (outbox pattern); handlers in `on: { 'square.launched': async (event, ctx) => ... }`
run after commit, at-least-once: make them idempotent (key by `event.id`). Add the payload schema to `packages/contracts/src/events.ts`.
The first release needs none.

Delivery is tracked per (event, module): oldest first; Live and Test modules get the handler (a failing handler is retried on later passes, 5 attempts, then
dead-lettered); a module in Develop is held and replayed once it is released. Handlers must be idempotent.

Manifest `defaultGrants` keys must start with `<id>.` (never `*` or `church.admin`); the registry refuses others. `church.admin` only counts as an install-wide grant.

## 13. Layout, components, tokens

**Layout rule (Anthony):** only the dashboard has the GlassBackdrop. Sign-in and every tool page use the plain background. Each tool has its
own left sidebar (or none). There is no global tool rail; users go back to the dashboard (logo / back arrow) to switch tools.

`@hct/ui` exports: `Button` (variants default/outline/secondary/ghost/destructive/link, sizes), `Card/CardHeader/CardTitle/CardContent`, `Input`,
`Textarea`, `Label`, `Select` (`options` prop), `Switch`, `Checkbox`, `Dialog/DialogContent`, `Sheet/SheetContent` (right side, full screen on phones;
use for add/edit), `Tabs`, `Badge`/`Chip` (`hue` prop for a tool-coloured pill), `Avatar` (stable hue from id), `Toaster`/`toast`, `DropdownMenu*`,
`Popover*`, `Table*`, `EmptyState`, `ToolIcon` (40px tinted square, lead-outlined glyph), `PageHeader` (title, description, primary action),
`ToolLayout`/`SidebarItem`, `AppTopBar`, `Logo`, `UiLink`, `cn`. Icons: `lucide-react` (16px inline, 20px nav, stroke 1.75).
Missing a component? Add it to `packages/ui` only if two tools need it; otherwise keep it in your module.

Tokens (Tailwind 4 utilities from `packages/ui/src/styles.css`; light and dark): `bg-background`, `bg-card`, `text-foreground`,
`text-muted-foreground`, `bg-muted`, `border`, `bg-primary` (sapphire `#24508F`), `text-primary-foreground`, `bg-accent`, `text-destructive`,
`bg-warning-bg text-warning`, `bg-success-bg text-success`, `rounded-lg` (12px), `rounded-md` (8px), `shadow-hover`, `shadow-overlay`.
Hues: `slate teal indigo plum gold brick olive violet rose tomato blue stone pine cyan`, as `var(--hue-<key>)` and `var(--hue-<key>-tint)`
or utilities `bg-hue-teal`, `text-hue-teal`, `bg-hue-teal-tint`. Default owners: people slate, ministry-map teal, pipeline indigo, square plum,
prayer gold, hosting brick, teaching olive, songbook violet, childcare rose, meals tomato, calendar blue, admin stone, agenda pine, worship cyan.
Type: Inter; titles 600; numbers `tabular`; page h1 24/30. Everything works at 360px; gutters 16/24/32; content max 1200.
Dates: "Fri, Dec 4" in lists, times "6:30 PM", in the house church's timezone. Sensitive data: show a lock icon.

## 13a. Help articles

Every tool ships its own help. Put short Markdown articles in `modules/<id>/ui/help/` and register them:

```ts
export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  // ...
});
```

```md
---

title: Publish a song set to the house church page
summary: Put this week's songs on the page so everyone can follow along.
routes: ['/songbook/sets/$setId'] # screens this is the help for (include /<id>); the most specific match wins
permission: songbook.sets # optional: hide unless the viewer holds it
audience: members # tools are always members; only shell articles can be `anyone`
order: 20 # lowest order is the tool's fallback article
---

1. Open **Sets** ...
```

- The `?` button and the Help center (`/help`) show an article only to people who can open the tool (and hold `permission`).
- Link to another article with `[text](help:songbook/add-a-song)`. Images go in `help/images/` and are linked as `images/name.png`.
- Voice: second person, verbs first, short numbered steps, buttons named exactly as in the UI, in bold. No "simply".
- `bun run test` fails on a bad front matter key, a `help:` link or image that points at nothing, or a `routes` entry that is not a route. It warns about a tool screen with no article.
- Articles are rendered to sanitized HTML at build time (`apps/web/help-build/`); raw HTML in an article is shown as text, except `<kbd>`.

## 14. What `ctx` gives you (ModuleContext)

Passed as `context` to procedures and as `ctx` to providers, sweeps and event handlers (`user` is null in sweeps/events/link requests).

| Member                                                                                      | Use                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.user`                                                                                  | `{ id, personId, communityId, name, email, isDeveloper }` or null. `api.can`/`authed` narrow it to non-null.                                                                                                                                                                                                                                                                                               |
| `ctx.communityId`                                                                           | The house church. Put it in every insert.                                                                                                                                                                                                                                                                                                                                                                  |
| `ctx.tx(fn, opts?)`                                                                         | Transaction scoped to the house church (RLS). `{ crossCommunity: true }` only if declared.                                                                                                                                                                                                                                                                                                                 |
| `ctx.can(p, scope?)`, `canAny(p)`, `assertCan(p, scope?)`, `personCan(personId, p, scope?)` | Permission checks.                                                                                                                                                                                                                                                                                                                                                                                         |
| `ctx.capabilities.call/callAll`                                                             | Section 8.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ctx.notify.send(key, to, props)`                                                           | Section 10.                                                                                                                                                                                                                                                                                                                                                                                                |
| `ctx.settings.get<T>() / set(v)`                                                            | Module settings.                                                                                                                                                                                                                                                                                                                                                                                           |
| `ctx.meetings`                                                                              | `get`, `list({from,to,includeCancelled})`, `next()`, `update(id, {title,location,note,kind,startsAt,endsAt})`, `cancel(id,{note,notify})`, `uncancel`, `kinds()`. Never write core tables yourself.                                                                                                                                                                                                        |
| `ctx.directory`                                                                             | `getPerson(s)`, `listPeople({search,status})`, `searchPeople(q)`, `listGroups()`, `groupMembers(groupIds)` (active people; Everyone = all), `groupsOf(personId)`, `householdOfPerson`, `getHousehold`, `listHouseholds`, `listFieldDefs`, `displayName`; writes (People module): `createPerson`, `updatePerson`, `archivePerson`, `createHousehold`, `updateHousehold` (check permissions yourself first). |
| `ctx.notes`                                                                                 | `add({personId, body, visibility:'private'\|'leaders'\|'community', source?: Ref})`, `listFor(personId)` (visibility enforced), `update`, `remove`.                                                                                                                                                                                                                                                        |
| `ctx.page`                                                                                  | `publish(item)`, `unpublish(key)`, `list()`: buttons on the house church page (section 9b).                                                                                                                                                                                                                                                                                                                |
| `ctx.links`                                                                                 | `create({action, personId, item?, data?}) -> {token,url}`, `verify(token, {action?})`.                                                                                                                                                                                                                                                                                                                     |
| `ctx.release.mode`                                                                          | `'develop' \| 'test' \| 'live'`: your module's release mode now. In `develop`, hold side effects instead of performing them.                                                                                                                                                                                                                                                                               |
| `ctx.outbox.hold(kind, payload)`                                                            | `kind` is `'job'` or `'calendar'`; records the would-be side effect in the Dev outbox (e.g. a Calendar write in Develop). `payload.subject` is shown.                                                                                                                                                                                                                                                      |
| `ctx.inTx(tx)`                                                                              | `{ directory, meetings, notes, settings }` running inside your `ctx.tx` transaction, so your rows and the kernel's commit or roll back together.                                                                                                                                                                                                                                                           |
| `ctx.jobs.enqueue(key)`, `ctx.events.publish(tx, type, payload)`, `ctx.now()`, `ctx.log`    | Section 11, 12.                                                                                                                                                                                                                                                                                                                                                                                            |

## 15. Testing

Vitest, no running app needed. `@hct/testing` gives you:

- `fakeContext({ permissions: ['x.access', { permission: 'x.manage', scope: 'childcare' }], settings, people, capabilities, now })` — in-memory
  notify (`ctx.sentEmails`), settings, links, fixed clock; denies by default.
- `call(router.proc, input, { context: ctx })` (oRPC) and `provide(manifest, 'profile.summary', input, ctx)`.
- `fakeContext({ mode, db })`: `ctx.release.mode` (default live), `ctx.outbox.hold` records into `ctx.held`; `ctx.tx` sets `app.community_id` like the kernel (RLS applies when the connection is not a superuser).
- `testDatabase(url, { nonSuperuser: true })` runs queries as a plain role so RLS is enforced; `admin` is a superuser handle for setup/cleanup.
- `testDatabase()` + `seedCommunity()` for tests that hit your local Postgres (the one you ran `db:push` on; `DATABASE_URL`/`TEST_DATABASE_URL`);
  pass `{ db }` to `fakeContext` so `ctx.tx` works; call `cleanup()` afterwards.

```ts
const ctx = fakeContext({ permissions: ['hello.access'], moduleId: 'hello' });
await expect(call(router.remove, { id: 'x' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
```

Put tests in `modules/<id>/tests/*.test.ts(x)`. Test permission denial, viewer visibility rules, sweep idempotence (run twice, assert one effect)
and capability output shapes.

## 16. Commands and checklist

```bash
bun run typecheck        # tsc, whole repo
bun run lint             # biome + dependency-cruiser (module boundaries). `bun run format` fixes formatting
bun run test             # vitest
bun run db:push          # dev only, against YOUR local database
bun run seed             # dev data + dev login
bun run dev              # server + vite
bun run build            # production web build
```

Before you finish: typecheck, lint and test pass; two list lines uncommented; no files in `migrations/`; no imports of other modules;
every procedure has a permission; sweeps are idempotent; sensitive data is flagged; UI works at 360px; copy uses the house words.

## 17. Known limits of the foundation (do not rely on, or tell the integrator)

- The People, Admin and real Dashboard screens are built elsewhere. Kernel admin APIs already exist at `/api/kernel` (accounts, groups, grants,
  fields, lists, community, emails, church, developer). The web has extension points: `apps/web/src/core-routes.tsx` (`coreRoutes`, `dashboardOverride`).
- "My profile" in the account menu links to `/people/me` (People provides it).
- `can()` reads grants on every request (no cache) by design.
- PGlite is not used; tests use fakes or your local Postgres.
- Module UIs are bundled eagerly (one bundle). Use `React.lazy` inside your pages for heavy parts (graphs, solver).
