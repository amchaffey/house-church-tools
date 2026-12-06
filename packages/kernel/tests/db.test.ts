import { defineEmail } from '@hct/kernel-sdk';
import { EmailShell } from '@hct/kernel-sdk/email';
import {
  authAccount,
  authSession,
  authUser,
  authVerification,
  eq,
  eventDelivery,
  invite,
  eventOutbox,
  grant,
  moduleRelease,
  moduleSeeded,
  community,
  meeting,
} from '@hct/kernel-sdk/db';
import { sql } from 'drizzle-orm';
import { createElement } from 'react';
import { z } from 'zod';
import { afterAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config.ts';
import { seedModuleDefaults, createCommunity } from '../src/communities.ts';
import { coreEmails } from '../src/core-emails.tsx';
import { createDirectory } from '../src/directory.ts';
import { Kernel } from '../src/kernel.ts';
import { Mailer, createNotify } from '../src/notify.ts';
import { ModuleRegistry } from '../src/registry.ts';
import { DB_URL, dbReady, email, makeCommunity, openPool, rid, testModule } from './helpers.ts';

const ready = await dbReady();
const env = loadEnv({ DATABASE_URL: DB_URL, DEVELOPER_EMAIL: 'dev-never@test.example' });
const { pool, db } = openPool();
afterAll(() => pool.end());

const mail = (key: string) =>
  defineEmail({
    key,
    name: key,
    trigger: 't',
    subject: 'Hi',
    opening: 'Hello',
    props: z.object({}).loose(),
    render: ({ opening }) => createElement(EmailShell, { communityName: 'x', children: opening } as never),
  });

describe.skipIf(!ready)('notify', () => {
  const a = rid();
  const b = rid();
  const registry = new ModuleRegistry(
    [testModule(a, { emails: [mail(`${a}.hello`)] }), testModule(b, { emails: [mail(`${b}.hello`)] })],
    coreEmails,
  );
  const deps = { db, env, registry, mailer: new Mailer(env) };

  it('a module may send only its own emails (and allowlisted kernel keys)', async () => {
    const c = await makeCommunity(db, 'N', [{ firstName: 'A', email: email() }]);
    const n = createNotify(deps, c.communityId, a);
    await expect(n.send(`${b}.hello`, { personId: c.people[0]!.id })).rejects.toThrow(/may not send/);
    await expect(n.send('identity.invite', { personId: c.people[0]!.id }, { url: 'x' })).rejects.toThrow(/may not send/);
    await expect(n.send(`${a}.hello`, { personId: c.people[0]!.id })).resolves.toHaveLength(1);
  });

  it('applies the stricter of caller and template owner release modes', async () => {
    const c = await makeCommunity(db, 'N2', [{ firstName: 'A', email: email() }]);
    const [p] = c.people;
    // caller a is Develop (no row); b is Live. The caller's mode wins for a core template.
    await db.insert(moduleRelease).values({ module: b, mode: 'live' }).onConflictDoNothing();
    const r = await createNotify(deps, c.communityId, a).send(
      'meetings.cancelled',
      { personId: p!.id },
      { meetingId: 'x', startsAt: new Date().toISOString() },
    );
    expect(r[0]!.status).toBe('held');
    await db
      .insert(moduleRelease)
      .values({ module: a, mode: 'live' })
      .onConflictDoUpdate({ target: moduleRelease.module, set: { mode: 'live' } });
    const r2 = await createNotify(deps, c.communityId, a).send(
      'meetings.cancelled',
      { personId: p!.id },
      { meetingId: 'x', startsAt: new Date().toISOString() },
    );
    expect(r2[0]!.status).not.toBe('held');
  });

  it('returns and logs the mail server error when sending fails', async () => {
    const c = await makeCommunity(db, 'N5', [{ firstName: 'A', email: email() }]);
    await db
      .insert(moduleRelease)
      .values({ module: a, mode: 'live' })
      .onConflictDoUpdate({ target: moduleRelease.module, set: { mode: 'live' } });
    const failing = {
      configured: true,
      send: async () => {
        throw new Error('535-5.7.8 Username and Password not accepted');
      },
    } as unknown as Mailer;
    const r = await createNotify({ ...deps, mailer: failing }, c.communityId, a).send(`${a}.hello`, {
      personId: c.people[0]!.id,
    });
    expect(r[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/535/) });
  });

  it('ignores recipients from another house church', async () => {
    const c1 = await makeCommunity(db, 'N3', [{ firstName: 'A', email: email() }]);
    const c2 = await makeCommunity(db, 'N4', [{ firstName: 'B', email: email() }]);
    const r = await createNotify(deps, c1.communityId, a).send(`${a}.hello`, [
      { personId: c1.people[0]!.id },
      { personId: c2.people[0]!.id },
    ]);
    expect(r.map((x) => x.status)).toEqual([expect.not.stringMatching(/skipped/), 'skipped']);
  });
});

describe.skipIf(!ready)('directory households', () => {
  it('refuses a household from another house church and members from another house church, changing nothing', async () => {
    const c1 = await makeCommunity(db, 'D1', [
      { firstName: 'A', email: email() },
      { firstName: 'B', email: email() },
    ]);
    const c2 = await makeCommunity(db, 'D2', [{ firstName: 'C', email: email() }]);
    const d1 = createDirectory(db, c1.communityId);
    const d2 = createDirectory(db, c2.communityId);
    const h2 = await d2.createHousehold({ name: 'Other', members: [{ personId: c2.people[0]!.id, role: 'adult' }] });
    // updating a household of another community must not touch its members
    await expect(d1.updateHousehold(h2.id, { members: [{ personId: c1.people[0]!.id, role: 'adult' }] })).rejects.toThrow();
    expect((await d2.getHousehold(h2.id))!.members.map((m) => m.personId)).toEqual([c2.people[0]!.id]);
    // members must be in the community
    const h1 = await d1.createHousehold({ name: 'Mine', members: [{ personId: c1.people[0]!.id, role: 'adult' }] });
    await expect(d1.updateHousehold(h1.id, { members: [{ personId: c2.people[0]!.id, role: 'adult' }] })).rejects.toThrow();
    expect((await d1.getHousehold(h1.id))!.members.map((m) => m.personId)).toEqual([c1.people[0]!.id]);
    await expect(d1.createHousehold({ name: 'Bad', members: [{ personId: c2.people[0]!.id, role: 'adult' }] })).rejects.toThrow();
    expect((await d1.listHouseholds()).map((h) => h.name)).toEqual(['Mine']);
  });

  it('keeps the sign-in email in step and protects reserved emails', async () => {
    const c = await makeCommunity(db, 'D3', [{ firstName: 'A', email: email('old') }]);
    const dir = createDirectory(db, c.communityId, { reservedEmails: ['boss@test.example'] });
    await expect(dir.createPerson({ firstName: 'X', lastName: 'Y', email: 'BOSS@test.example' })).rejects.toThrow(/reserved/);
    await expect(dir.updatePerson(c.people[0]!.id, { email: 'boss@test.example' })).rejects.toThrow(/reserved/);
    const updated = await dir.updatePerson(c.people[0]!.id, { email: email('new') });
    expect(updated.email).toMatch(/^new-/);
  });

  it('a changed sign-in email also drops linked social accounts, unused invites and pending tokens', async () => {
    const c = await makeCommunity(db, 'D4', [{ firstName: 'A', email: email('before') }]);
    const pid = c.people[0]!.id;
    const uid = `u-${rid()}`;
    await db.insert(authUser).values({ id: uid, name: 'A', email: c.people[0]!.email!, emailVerified: true, personId: pid } as never);
    await db.insert(authAccount).values([
      { id: `${uid}-c`, userId: uid, accountId: uid, providerId: 'credential' },
      { id: `${uid}-g`, userId: uid, accountId: 'g1', providerId: 'google' },
    ]);
    await db.insert(authSession).values({ id: `${uid}-s`, userId: uid, token: `t-${uid}`, expiresAt: new Date(Date.now() + 1e6) } as never);
    await db
      .insert(authVerification)
      .values({ id: `${uid}-v`, identifier: `reset-password:${uid}`, value: uid, expiresAt: new Date(Date.now() + 1e6) });
    await db.insert(invite).values({ personId: pid, tokenHash: `h-${uid}` });
    await createDirectory(db, c.communityId).updatePerson(pid, { email: email('after') });
    expect((await db.select().from(authAccount).where(eq(authAccount.userId, uid))).map((a) => a.providerId)).toEqual(['credential']);
    expect(await db.select().from(authSession).where(eq(authSession.userId, uid))).toHaveLength(0);
    expect(await db.select().from(authVerification).where(eq(authVerification.value, uid))).toHaveLength(0);
    const inv = await db.select().from(invite).where(eq(invite.personId, pid));
    expect(inv.every((i) => i.usedAt)).toBe(true);
  });
});

describe.skipIf(!ready)('seeding and sweeps', () => {
  const id = rid();
  const manifest = testModule(id, { defaultGrants: { everyone: [`${id}.access`] } });

  it('seedModuleDefaults is race safe: concurrent runs insert the grants once', async () => {
    const registry = new ModuleRegistry([manifest]);
    const { communityId } = await createCommunity(db, new ModuleRegistry([]), { name: 'S1' });
    await Promise.all([1, 2, 3, 4].map(() => seedModuleDefaults(db, registry, communityId)));
    const rows = await db.select().from(grant).where(eq(grant.communityId, communityId));
    expect(rows.filter((g) => g.permission === `${id}.access`)).toHaveLength(1);
    expect(
      (await db.select().from(moduleSeeded).where(eq(moduleSeeded.communityId, communityId))).filter((r) => r.moduleKey === id),
    ).toHaveLength(1);
  });

  it('sweep skips while another run holds the advisory lock', async () => {
    const k = new Kernel({ env, modules: [], database: { pool, db } });
    const holder = await pool.connect();
    try {
      await holder.query('select pg_advisory_lock(7240001)');
      expect(await k.sweep()).toBe(false);
    } finally {
      await holder.query('select pg_advisory_unlock(7240001)');
      holder.release();
    }
    expect(await k.sweep()).toBe(true);
  });
});

describe.skipIf(!ready)('events', () => {
  it('delivers in order to Live and Test modules, holds Develop, retries then dead-letters', async () => {
    const live = rid();
    const dev = rid();
    const bad = rid();
    const seen: string[] = [];
    const type = `t.${rid()}`;
    let badCalls = 0;
    const mods = [
      testModule(live, { on: { [type]: async (e) => void seen.push(`${live}:${(e.payload as { n: number }).n}`) } }),
      testModule(dev, { on: { [type]: async () => void seen.push(`${dev}`) } }),
      testModule(bad, {
        on: {
          [type]: async () => {
            badCalls++;
            throw new Error('boom');
          },
        },
      }),
    ];
    const k = new Kernel({ env, modules: mods, database: { pool, db } });
    const c = await makeCommunity(db, 'E1');
    for (const m of [live, dev, bad])
      await db.execute(sql`insert into core.community_module (community_id, module_key) values (${c.communityId}, ${m})`);
    for (const m of [live, bad]) await db.insert(moduleRelease).values({ module: m, mode: 'test' });
    await db.insert(eventOutbox).values([
      { type, communityId: c.communityId, payload: { n: 2 }, occurredAt: new Date('2026-01-02') },
      { type, communityId: c.communityId, payload: { n: 1 }, occurredAt: new Date('2026-01-01') },
    ]);
    for (let i = 0; i < Kernel.MAX_EVENT_ATTEMPTS + 1; i++) await k.dispatchEvents();
    expect(seen.filter((s) => s.startsWith(live))).toEqual([`${live}:1`, `${live}:2`]); // ordered, once each
    expect(seen).not.toContain(dev); // Develop: held
    expect(badCalls).toBe(2 * Kernel.MAX_EVENT_ATTEMPTS);
    const d = await db.select().from(eventDelivery);
    expect(d.filter((x) => x.moduleKey === bad && x.status === 'dead')).toHaveLength(2);
    expect(d.filter((x) => x.moduleKey === dev && x.status === 'held')).toHaveLength(2);
    // releasing the Develop module replays what it missed
    await db.insert(moduleRelease).values({ module: dev, mode: 'test' });
    await k.dispatchEvents();
    expect(seen.filter((s) => s === dev)).toHaveLength(2);
  });
});

describe.skipIf(!ready)('leaders and bulk invite', () => {
  it('Leaders get core.notes.leaders at creation, and the backfill is idempotent', async () => {
    const { ensureLeaderGrants } = await import('../src/communities.ts');
    const { communityId } = await createCommunity(db, new ModuleRegistry([]), { name: 'L1' });
    const count = async () =>
      (await db.select().from(grant).where(eq(grant.communityId, communityId))).filter((g) => g.permission === 'core.notes.leaders').length;
    expect(await count()).toBe(1);
    await ensureLeaderGrants(db, communityId);
    expect(await count()).toBe(1);
    await db.delete(grant).where(sql`${grant.communityId} = ${communityId} and ${grant.permission} = 'core.notes.leaders'`);
    await ensureLeaderGrants(db, communityId);
    await ensureLeaderGrants(db, communityId);
    expect(await count()).toBe(0); // an admin's removal sticks
  });
  it('the backfill grants once for a house church created before the grant existed', async () => {
    const { ensureLeaderGrants } = await import('../src/communities.ts');
    const { communityId } = await createCommunity(db, new ModuleRegistry([]), { name: 'L2' });
    await db.delete(grant).where(sql`${grant.communityId} = ${communityId} and ${grant.permission} = 'core.notes.leaders'`);
    await db
      .delete(moduleSeeded)
      .where(sql`${moduleSeeded.communityId} = ${communityId} and ${moduleSeeded.moduleKey} = 'core:leaders-notes-grant'`);
    await ensureLeaderGrants(db, communityId);
    await ensureLeaderGrants(db, communityId);
    expect(
      (await db.select().from(grant).where(eq(grant.communityId, communityId))).filter((g) => g.permission === 'core.notes.leaders'),
    ).toHaveLength(1);
  });
  it('emailInUse sees every house church and answers only yes or no', async () => {
    const e = email('taken');
    const c1 = await makeCommunity(db, 'E1', [{ firstName: 'A', email: e }]);
    const c2 = await makeCommunity(db, 'E2', []);
    expect(await createDirectory(db, c2.communityId).emailInUse(e.toUpperCase())).toBe(true);
    expect(await createDirectory(db, c1.communityId).emailInUse(email('free'))).toBe(false);
  });
  it('bulk invite reaches adult members with an email only', async () => {
    const { isBulkInvitable } = await import('@hct/contracts');
    expect(isBulkInvitable({ personStatus: 'member', email: 'a@x', householdRole: 'adult' })).toBe(true);
    expect(isBulkInvitable({ personStatus: 'member', email: 'a@x', householdRole: null })).toBe(true);
    expect(isBulkInvitable({ personStatus: 'member', email: 'a@x', householdRole: 'child' })).toBe(false);
    expect(isBulkInvitable({ personStatus: 'visitor', email: 'a@x', householdRole: 'adult' })).toBe(false);
    expect(isBulkInvitable({ personStatus: 'member', email: null, householdRole: 'adult' })).toBe(false);
  });
});

describe.skipIf(!ready)('church time zone', () => {
  it('house church meetings are planned in the whole church time zone', async () => {
    const { churchTimezone } = await import('../src/church.ts');
    const { ensureUpcomingMeetings } = await import('../src/meetings.ts');
    const { communityId } = await createCommunity(db, new ModuleRegistry([]), { name: 'TZ' });
    const [c] = await db.select().from(community).where(eq(community.id, communityId));
    const now = new Date();
    await ensureUpcomingMeetings(db, communityId, now, 2);
    const got = await db.select().from(meeting).where(eq(meeting.communityId, communityId));
    const tz = await churchTimezone(db);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    expect(got.length).toBeGreaterThan(0);
    for (const m of got) expect(local.format(m.startsAt)).toBe(c!.startTime);
  });
});
