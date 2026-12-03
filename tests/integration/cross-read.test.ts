import { song } from '../../modules/songbook/server/schema.ts';
import { testDatabase } from '@hct/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

describe.skipIf(!process.env.DATABASE_URL)('cross-community read policy', () => {
  it('lets a crossCommunity transaction see other house churches only for shared songs', async () => {
    const t = testDatabase(undefined, { nonSuperuser: true });
    const a = await t.seedCommunity();
    const b = await t.seedCommunity();
    try {
      await t.admin.insert(song).values([
        { communityId: a.communityId, title: 'A private', body: 'x', shared: false },
        { communityId: a.communityId, title: 'A shared', body: 'x', shared: true },
      ] as never);
      const titles = await t.db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.community_id', ${b.communityId}, true), set_config('app.cross_community', 'on', true)`);
        return (await tx.select({ title: song.title }).from(song)).map((r) => r.title);
      });
      expect(titles).toContain('A shared');
      expect(titles).not.toContain('A private');
    } finally {
      await a.cleanup();
      await b.cleanup();
      await t.end();
    }
  });
});
