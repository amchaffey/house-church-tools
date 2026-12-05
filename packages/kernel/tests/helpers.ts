import { uuidv7 } from '@hct/contracts';
import { type ModuleManifest, defineModule } from '@hct/kernel-sdk';
import { church, community, person } from '@hct/kernel-sdk/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Db } from '@hct/kernel-sdk';

export const DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct';

/** True when the local database is reachable and has the current core schema (skip DB tests otherwise). */
export async function dbReady(): Promise<boolean> {
  const pool = new pg.Pool({ connectionString: DB_URL, max: 1 });
  try {
    await pool.query('select pattern_date from core.meeting limit 0');
    await pool.query('select 1 from core.event_delivery limit 0');
    return true;
  } catch {
    console.warn('[tests] database not ready (run bun run db:push): skipping database tests');
    return false;
  } finally {
    await pool.end();
  }
}

export const rid = () => `m${uuidv7().replace(/-/g, '').slice(-10)}`;

/** A throwaway module that declares `<id>.access` and nothing else. */
export const testModule = (id: string, extra: Partial<ModuleManifest> = {}) =>
  defineModule({ id, permissions: { [`${id}.access`]: { label: 'Use it' } }, ...extra });

export async function makeCommunity(db: Db, name = 'T', people: { firstName: string; email: string; archived?: boolean }[] = []) {
  const [ch] = await db.insert(church).values({ name: 'Test Church' }).returning();
  const [c] = await db
    .insert(community)
    .values({ churchId: ch!.id, name, pageSlug: `t-${uuidv7().slice(-12)}` })
    .returning();
  const ps = people.length
    ? await db
        .insert(person)
        .values(
          people.map((p) => ({
            firstName: p.firstName,
            lastName: 'T',
            email: p.email,
            communityId: c!.id,
            archivedAt: p.archived ? new Date() : null,
          })),
        )
        .returning()
    : [];
  return { communityId: c!.id, churchId: ch!.id, people: ps };
}

export const openPool = () => {
  const pool = new pg.Pool({ connectionString: DB_URL, max: 4 });
  return { pool, db: drizzle(pool) as unknown as Db };
};
export const email = (p = 'u') => `${p}-${uuidv7()}@test.example`;
