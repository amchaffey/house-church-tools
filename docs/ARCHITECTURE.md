# Architecture (short)

Full design: `specs/master-design.md`, `specs/songbook-multichurch.md` (multi-church layer), `specs/shell-people-email.md`, `design-system.md` in project files.

## Shape

```
apps/server     Hono app: boots the kernel + the static module list, /api/auth (Better Auth), /api/kernel (kernel oRPC),
                /api/<module> (each module's oRPC router), /internal/wake, /health, serves the built SPA
apps/web        Vite + React 19 SPA: TanStack Router (code-based, module routes under /<id>), Query, sign-in/invite/reset/link pages
packages/contracts   Zod: Ref, Section, capability + slot + event contracts, can() evaluation, uuidv7. No dependencies on anything else
packages/kernel-sdk  What modules code against: defineModule/defineModuleUi, api builders, ModuleContext types, core Drizzle schema,
                     moduleDb() (RLS tables), client hooks (useMe, useCan, Slot, useCapability, createModuleApi), email components
packages/kernel      Server services: identity, access, directory, meetings, notes, notify, links, settings, registry, release, sweeps, kernel API
packages/ui          Tokens (Tailwind 4) and components (Radix based, owned here), AppTopBar, ToolLayout, ToolIcon
packages/testing     fakeContext, call/provide, testDatabase for module tests
modules/<id>         One tool each: server/ ui/ shared/ tests/
```

Dependency rules (enforced by `bun run lint`): modules -> sdk/contracts/ui only; kernel packages never import modules; ui is a leaf;
the web imports kernel types only (`import type`).

## Request flow

1. Better Auth session cookie -> kernel resolves user -> person -> house church (`community_id`).
2. `/api/<module>/...`: the app checks the module is visible (release mode + `community_module` switch) and the user holds `<id>.access`,
   builds a `ModuleContext` for that module, and hands it to the module's oRPC router. Procedures declare permissions (`api.can`).
3. Data access is `ctx.tx(fn)`: a transaction that sets `app.community_id`; module tables have RLS policies on `community_id` as a backstop.
4. Cross-module work goes through contracts: capabilities (`ctx.capabilities`), UI slots (`<Slot/>`), events (outbox then in-process dispatch).

## Multi-church

One `church` row, many `community` rows (house churches). `person.community_id`, `grant.community_id` (null only for `church.admin`), groups
per house church (Everyone automatic, Admins `*`, Leaders), `community_module(community_id, module_key, enabled)` (missing row = off).
`church.admin` is install-wide, not implied by `*`. The developer (`DEVELOPER_EMAIL`) is not a grant.

## Release

`module_release(module, mode)`: no row = Develop. Visible = enabled in the house church AND (Live OR viewer is developer). Develop: emails to the Dev
outbox, sweeps held. Test: runs, emails only to the developer. Live: normal. People/Admin always live. Applied to tiles, routes, slots, capabilities,
Notify and sweeps.

## Sleeping app: sweeps

Production is one Fly machine (app + Postgres 18 on a 1 GB volume) with auto stop/start. There are no cron timers. On startup and on an hourly
`POST /internal/wake` (header `x-wake-secret`, called by a scheduled Fly machine) the kernel runs: seed module defaults, create upcoming meetings from each house
church's pattern, every module's `jobs[].sweep(ctx, now)` per enabled house church, then files waiting problem reports on GitHub and deletes old screenshots, then dispatches pending events. Everything is idempotent.
pg-boss is used only for `ctx.jobs.enqueue` (retries).

## Feedback: problem reports to GitHub issues

Signed-in members send a bug, idea or question from a dialog in the shell (`api.feedback.submit`, kernel `Feedback` service in `packages/kernel/src/feedback.ts`).
The report is saved first in `core.feedback_report` (the reporter's email stays there; the issue shows first name and last initial only), then filed as a GitHub issue
inline with a 5-second timeout. If that fails the row stays `saved` and the hourly sweep retries (5 tries, then `failed`; Developer > Feedback has Retry).
Limits, counted in Postgres: 10 reports per person per day (the developer is exempt) and 50 GitHub issues per day app-wide (past that, reports wait as `saved`).
GitHub access is a GitHub App (`github.ts`, no dependency): an RS256 JWT signed with Web Crypto is traded for an installation token that is cached until 5 minutes before it expires.
Secrets: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (PKCS#1 or PKCS#8 PEM), `GITHUB_APP_INSTALLATION_ID`, `GITHUB_REPO` (`owner/name`). With any unset the reports are saved and
Developer > Feedback shows "GitHub not set up" (like SMTP console mode). A screenshot (JPEG, up to 1.5 MB) is stored in the row and served at `GET /f/<128-bit key>.jpg`
(registered before the SPA fallback; deleted 90 days after the report). The version in each issue and in `/health` is `package.json` plus the short git commit from the build
argument `GIT_SHA` ("dev" when missing): deploy with `fly deploy --build-arg GIT_SHA=$(git rev-parse --short HEAD)`.

## Database roles and RLS

Migrations (`scripts/migrate.ts`, run by the entrypoint as the Postgres superuser over the unix socket) apply `migrations/`, FORCE row level security on every
community table, and create the login role `hct_app` (NOSUPERUSER NOBYPASSRLS, owns nothing; grants and default privileges for all app schemas, own `pgboss` schema).
The app runs as its own OS user with `hct_app` over TCP (password from `APP_DB_PASSWORD` or generated on the volume) and refuses to boot in production on a role that bypasses RLS.
Production also refuses to boot with a default/short `APP_SECRET` or missing `APP_URL`/`WAKE_SECRET`. Link signing uses HMAC(APP_SECRET, 'hct-links').

## Auth

Better Auth on Drizzle (schema `core`: user, session, account, verification). Public sign-up is closed: accounts come from an invite link (works once,
sets a password) or Google when the email is already in the directory. Reset link: 1 hour, once, generic response for unknown emails. Signed action
links (`/a/<token>`, HMAC, no expiry) are not logins; the write is a POST from a confirm page.

## Deploy

`Dockerfile` (postgres:18 + bun), `deploy/entrypoint.sh` (initdb on first boot, start Postgres, run migrations if any, start the app, on SIGTERM stop the app then
`pg_ctl stop -m fast`), `fly.toml` (shared-cpu-1x 512 MB, volume `/data`, min_machines_running=0, kill_timeout=30). Hourly wake-up command is in `fly.toml`.
Not built or deployed from this environment.
