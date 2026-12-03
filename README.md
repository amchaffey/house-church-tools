# House Church Tools

A small kernel plus independent modules (people, songbook, prayer, ministry map, pipeline, square, scheduling, meals, calendar, agenda) for house churches.
TypeScript monorepo: Bun, Hono, oRPC, Zod 4, Drizzle, PostgreSQL, Better Auth, React 19, Vite, TanStack Router/Query, Tailwind 4.

## Quick start

```bash
bun install
bash scripts/dev-db.sh hct          # local Postgres cluster in /home/user/pgdata on :5432, creates database hct
cp .env.example .env
bun run db:push                     # dev schema sync (never commit migrations from module branches)
bun run seed                        # church, house church, groups, dev login
bun run dev                         # server :3000, web http://localhost:5173
```

Dev login: `dev@example.com` / `devpassword123` (developer + admin + church admin; dev only).

## Commands

`bun run typecheck` · `bun run lint` (Biome + module boundary check) · `bun run test` · `bun run build` · `bun run db:push` · `bun run seed` · `bun run dev`

## Docs

- `docs/MODULE_GUIDE.md`: how to build a module (start here)
- `docs/ARCHITECTURE.md`: how the pieces fit, release modes, sweeps, deploy
- `docs/example-module/hello`: a complete reference module
