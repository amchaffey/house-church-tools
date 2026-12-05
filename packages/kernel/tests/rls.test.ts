import { uuidv7 } from '@hct/contracts';
import { fakeContext, testDatabase } from '@hct/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbReady } from './helpers.ts';

const ready = await dbReady();

const add2 = (tx: { execute: (q: any) => Promise<unknown> }, communityId: string) =>
  tx.execute(
    sql.raw(
      `insert into core.page_item (id, community_id, module, key, kind, title, section) values ('${uuidv7()}', '${communityId}', 'x', 'y', 'k', 'T', 'week')`,
    ),
  );

describe.skipIf(!ready)('row level security as a non-superuser', () => {
  const t = testDatabase(undefined, { nonSuperuser: true });
  const schema = `rlstest_${uuidv7().replace(/-/g, '').slice(-8)}`;
  let seed: Awaited<ReturnType<typeof t.seedCommunity>>;
  let other: Awaited<ReturnType<typeof t.seedCommunity>>;

  beforeAll(async () => {
    seed = await t.seedCommunity();
    other = await t.seedCommunity();
    await t.admin.execute(sql.raw(`create schema "${schema}"`));
    await t.admin.execute(
      sql.raw(`create table "${schema}"."thing" (id serial primary key, community_id uuid not null, label text not null);
        alter table "${schema}"."thing" enable row level security;
        create policy thing_community on "${schema}"."thing" as permissive for all
          using (community_id = nullif(current_setting('app.community_id', true), '')::uuid)
          with check (community_id = nullif(current_setting('app.community_id', true), '')::uuid)`),
    );
    await t.setupRole(); // grants on the new schema
    await t.admin.execute(
      sql.raw(
        `insert into "${schema}"."thing" (community_id, label) values ('${seed.communityId}','mine'), ('${other.communityId}','theirs')`,
      ),
    );
  });
  afterAll(async () => {
    await t.admin.execute(sql.raw(`drop schema "${schema}" cascade`));
    await seed.cleanup();
    await other.cleanup();
    await t.end();
  });

  it('runs as a role that cannot bypass RLS', async () => {
    const r = await t.db.execute(sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`);
    expect(r.rows[0]).toMatchObject({ rolsuper: false, rolbypassrls: false });
  });

  it('fakeContext.tx sets the community: only that community is visible and writable', async () => {
    const ctx = fakeContext({ db: t.db, communityId: seed.communityId });
    const rows = await ctx.tx((tx) => tx.execute(sql.raw(`select label from "${schema}"."thing"`)));
    expect(rows.rows.map((r: any) => r.label)).toEqual(['mine']);
    await expect(
      ctx.tx((tx) => tx.execute(sql.raw(`insert into "${schema}"."thing" (community_id, label) values ('${other.communityId}', 'x')`))),
    ).rejects.toThrow();
  });

  it('outside ctx.tx nothing is visible', async () => {
    const r = await t.db.execute(sql.raw(`select label from "${schema}"."thing"`));
    expect(r.rows).toEqual([]);
  });

  it('core.page_item is isolated per house church too', async () => {
    const add = (communityId: string, key: string) =>
      t.admin.execute(
        sql.raw(
          `insert into core.page_item (id, community_id, module, key, kind, title, section) values ('${uuidv7()}', '${communityId}', 'x', '${key}', 'k', 'T', 'week')`,
        ),
      );
    await add(seed.communityId, 'mine');
    await add(other.communityId, 'theirs');
    expect((await t.db.execute(sql.raw('select key from core.page_item'))).rows).toEqual([]);
    const ctx = fakeContext({ db: t.db, communityId: seed.communityId });
    const rows = await ctx.tx((tx) => tx.execute(sql.raw('select key from core.page_item')));
    expect(rows.rows.map((r: any) => r.key)).toEqual(['mine']);
    await expect(ctx.tx((tx) => add2(tx, other.communityId))).rejects.toThrow();
  });
});
