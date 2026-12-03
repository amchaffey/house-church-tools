/**
 * Cross-module flows against a real database, with every module registered (the same list the server boots).
 * Needs DATABASE_URL (run `bun run db:push` first). Uses its own house church and cleans up after itself.
 */
import { Kernel, createCommunity, kernelRouter, loadEnv } from '@hct/kernel';
import type { SessionUser } from '@hct/kernel';
import type { Db, ModuleContext } from '@hct/kernel-sdk';
import { community, meeting, moduleRelease, person, church, eq, eventDelivery, eventOutbox, household } from '@hct/kernel-sdk/db';
import { call } from '@orpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { modules } from '../../apps/server/src/modules.ts';
import { router as pipeline } from '../../modules/pipeline/server/router.ts';
import { router as square } from '../../modules/square/server/router.ts';
import { DEFAULT_TYPES } from '../../modules/scheduling/server/defaults.ts';
import { assignment, scheduleType } from '../../modules/scheduling/server/schema.ts';
import * as mealsT from '../../modules/meals/server/schema.ts';
import * as agendaT from '../../modules/agenda/server/schema.ts';
import * as mm from '../../modules/ministry-map/server/schema.ts';
import { ensureTiers } from '../../modules/ministry-map/server/data.ts';
import { focusNote } from '../../modules/pipeline/server/schema.ts';
import { and, desc } from 'drizzle-orm';

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const ready = url
  ? await new pg.Pool({ connectionString: url, max: 1 }).query('select 1 from calendar.sync_run limit 0').then(
      () => true,
      () => false,
    )
  : false;

describe.skipIf(!ready)('modules working together', () => {
  const pool = new pg.Pool({ connectionString: url, max: 6 });
  const db = drizzle(pool) as unknown as Db;
  const env = loadEnv({ DATABASE_URL: url!, APP_SECRET: 'x'.repeat(40), APP_URL: 'http://localhost:3999' });
  const kernel = new Kernel({ env, modules, database: { pool, db } });
  const savedModes = new Map<string, string | null>();
  let communityId = '';
  let churchId = '';
  let maker: SessionUser;
  const who: Record<string, { id: string }> = {};
  let makerCtx: (moduleId: string) => ModuleContext;
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

  const asMaker = (moduleId: string) => ({ context: makerCtx(moduleId) });
  const cap = (name: string, input: unknown) =>
    call(kernelRouter.capability, { name, input }, { context: { kernel, user: maker } as never });

  beforeAll(async () => {
    // every module Live (restored afterwards)
    const prior = await db.select().from(moduleRelease);
    for (const r of prior) savedModes.set(r.module, r.mode);
    for (const id of kernel.registry.ids()) {
      await db
        .insert(moduleRelease)
        .values({ module: id, mode: 'live' })
        .onConflictDoUpdate({ target: moduleRelease.module, set: { mode: 'live' } });
    }
    const tag = Math.random().toString(16).slice(2, 8);
    const made = await createCommunity(db, kernel.registry, {
      name: `Integration ${tag}`,
      modules: kernel.registry.ids(),
      admins: [{ firstName: 'Maya', lastName: 'Maker', email: `maya-${tag}@t.example` }],
    });
    communityId = made.communityId;
    const [c] = await db.select().from(community).where(eq(community.id, communityId));
    churchId = c!.churchId;
    const mk = (await db.select().from(person).where(eq(person.id, made.adminPersonIds[0]!)))[0]!;
    const ppl = await db
      .insert(person)
      .values(
        ['Dana', 'Dgroup', 'Hank', 'Hand', 'Mia', 'Mapped'].reduce<
          { firstName: string; lastName: string; email: string; communityId: string }[]
        >(
          (a, _n, i, all) =>
            i % 2
              ? a
              : [...a, { firstName: all[i]!, lastName: all[i + 1]!, email: `${all[i]!.toLowerCase()}-${tag}@t.example`, communityId }],
          [],
        ),
      )
      .returning();
    for (const p of ppl) who[p.firstName] = p;
    who.Maya = mk;
    maker = {
      id: `auth-${tag}`,
      personId: mk.id,
      communityId,
      name: 'Maya Maker',
      email: mk.email!,
      isDeveloper: true,
      isChurchAdmin: false,
      isAdmin: true,
    } as SessionUser;
    makerCtx = (moduleId) => kernel.context({ moduleId, communityId, user: maker, mode: 'live' });
  });

  afterAll(async () => {
    for (const id of kernel.registry.ids()) {
      const was = savedModes.get(id);
      if (was)
        await db
          .update(moduleRelease)
          .set({ mode: was as never })
          .where(eq(moduleRelease.module, id));
      else await db.delete(moduleRelease).where(eq(moduleRelease.module, id));
    }
    await db.delete(household).where(eq(household.communityId, communityId));
    await db.delete(person).where(eq(person.communityId, communityId));
    await db.delete(community).where(eq(community.id, communityId));
    await pool.end();
  });

  it('relations.disciplesOf: a D-Group leader\'s members and map links show in Pipeline "My disciples"', async () => {
    const ctx = makerCtx('ministry-map');
    await ensureTiers(ctx);
    const tiers = await db.select().from(mm.tier).where(eq(mm.tier.communityId, communityId));
    const holder = tiers.find((t) => t.holdsGroups)!;
    const [g] = await db
      .insert(mm.dgroup)
      .values({ communityId, name: 'Maya group', splitValue: 'male', leaderPersonId: maker.personId })
      .returning();
    await db.insert(mm.placement).values([
      { personId: maker.personId, communityId, tierId: holder.id, dgroupId: g!.id },
      { personId: who.Dana!.id, communityId, tierId: holder.id, dgroupId: g!.id },
      { personId: who.Mia!.id, communityId, tierId: holder.id, dgroupId: null },
    ]);
    await db.insert(mm.discipleship).values({ communityId, makerId: maker.personId, discipleId: who.Mia!.id });

    const list = await call(pipeline.disciples, undefined, asMaker('pipeline'));
    const byName = Object.fromEntries(list.map((d) => [d.person.name, d.via]));
    expect(byName).toMatchObject({ 'Dana Dgroup': 'dgroup', 'Mia Mapped': 'map' });
  });

  it("relations.handAdded: a hand-added disciple (Pipeline) appears in Square's picker next to Ministry Map disciples", async () => {
    await call(pipeline.discipleAdd, { personId: who.Hank!.id }, asMaker('pipeline'));
    const picker = await call(square.disciples, undefined, asMaker('square'));
    const names = picker.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['Dana Dgroup', 'Mia Mapped', 'Hank Hand']));
    expect(new Set(names).size).toBe(names.length);
  });

  it('square.launched adds a milestone note to the linked Pipeline focus', async () => {
    const tpl = await call(pipeline.template, undefined, asMaker('pipeline'));
    const growth = tpl.columns.find((c) => c.kind === 'growth')!;
    const opt = tpl.options.find((o) => o.columnId === growth.id)!;
    const f = await call(pipeline.focusAdd, { personId: who.Dana!.id, optionId: opt.id }, asMaker('pipeline'));
    const track = await call(
      square.start,
      { discipleId: who.Dana!.id, skillRef: { type: 'pipeline.focus', id: f.focusId }, stage: 4 },
      asMaker('square'),
    );
    const moved = await call(square.move, { id: track.id, direction: 'advance', launched: true }, asMaker('square'));
    expect(moved.status).toBe('launched');
    await kernel.dispatchEvents();
    const notes = await db
      .select()
      .from(focusNote)
      .where(and(eq(focusNote.focusId, f.focusId), eq(focusNote.milestone, true)));
    expect(notes).toHaveLength(1);
    // replaying the dispatch does not duplicate it
    await kernel.dispatchEvents();
    expect(await db.select().from(focusNote).where(eq(focusNote.focusId, f.focusId))).toHaveLength(1);
  });

  it('refs.resolve: the Pipeline focus Ref resolves through the kernel capability', async () => {
    const tpl = await call(pipeline.template, undefined, asMaker('pipeline'));
    const opt = tpl.options.find((o) => tpl.columns.find((c) => c.id === o.columnId)?.kind === 'growth')!;
    const f = await call(pipeline.focusAdd, { personId: who.Mia!.id, optionId: opt.id }, asMaker('pipeline'));
    const out = (await cap('refs.resolve', { refs: [{ type: 'pipeline.focus', id: f.focusId }] })) as {
      label: string;
      ref: { id: string };
    }[];
    expect(out.some((r) => r.ref.id === f.focusId && r.label.includes('Mia'))).toBe(true);
  });

  describe('meeting capabilities', () => {
    let mid = '';
    beforeAll(async () => {
      const startsAt = new Date(Date.now() + 3 * 86_400_000);
      const [m] = await db
        .insert(meeting)
        .values({ communityId, startsAt, endsAt: new Date(startsAt.getTime() + 2 * 3600_000), kind: 'regular', patternDate: null } as never)
        .returning();
      mid = m!.id;
      // Scheduling creates its default types on first use; seed them for this house church (a superuser test connection ignores row level security)
      await db.insert(scheduleType).values(DEFAULT_TYPES.map((d, position) => ({ ...d, communityId, position })) as never);
      // Scheduling: publish a hosting assignment for Hank's household
      const hh = await makerCtx('scheduling').directory.createHousehold({
        name: 'Hand home',
        members: [{ personId: who.Hank!.id, role: 'adult' }],
      });
      const [hosting] = await db
        .select()
        .from(scheduleType)
        .where(and(eq(scheduleType.communityId, communityId), eq(scheduleType.key, 'hosting')));
      await db.insert(assignment).values({
        communityId,
        meetingId: mid,
        scheduleTypeId: hosting!.id,
        slot: 1,
        householdId: hh.id,
        state: 'published',
        publishedAt: new Date(),
      } as never);
      // Meals: a theme and a plan for the meeting, plus a yes RSVP from the household
      const [th] = await db.insert(mealsT.theme).values({ communityId, name: 'Taco night' }).returning();
      await db.insert(mealsT.plan).values({ communityId, meetingId: mid, themeId: th!.id });
      await db
        .insert(mealsT.rsvp)
        .values({ communityId, meetingId: mid, householdId: hh.id, answer: 'yes', answeredBy: who.Hank!.id, guests: 2 });
    });

    it('meeting.fragments: Scheduling (HOST) and Meals (MEAL) both reach the dashboard card', async () => {
      const frags = (await cap('meeting.fragments', { meetingIds: [mid] })) as { key: string; text: string; meetingId: string }[];
      expect(frags.find((f) => f.key === 'host')?.text).toContain('Hand home');
      expect(frags.find((f) => f.key === 'meal')?.text).toBe('Taco night');
      expect(frags.every((f) => f.meetingId === mid)).toBe(true);
    });

    it("meeting.assignments (Scheduling) feeds Meals' host lookup", async () => {
      const a = (await cap('meeting.assignments', { meetingId: mid })) as { scheduleKey: string; assignee: { type: string } }[];
      expect(a).toEqual([
        expect.objectContaining({ scheduleKey: 'hosting', assignee: expect.objectContaining({ type: 'core.household' }) }),
      ]);
    });

    it('meeting.attendees (Meals) lists the yes household members', async () => {
      const a = (await cap('meeting.attendees', { meetingId: mid })) as { person: { id: string }; guests?: number }[];
      expect(a.map((x) => x.person.id)).toEqual([who.Hank!.id]);
      expect(a[0]!.guests).toBe(2);
    });

    it("calendar.events: Agenda meetings come through, and Calendar's desired set merges them with fragments", async () => {
      const startsAt = new Date(Date.now() + 5 * 86_400_000);
      await db
        .insert(agendaT.meeting)
        .values({
          communityId,
          title: 'Leaders meeting',
          startsAt,
          picksDueOn: '2026-12-01',
          finalizeDueOn: '2026-12-02',
          status: 'scheduled',
        } as never);
      const events = (await makerCtx('calendar').capabilities.callAll('calendar.events', {
        range: { from: new Date(), to: new Date(Date.now() + 30 * 86_400_000) },
      })) as { key: string; title: string }[];
      expect(events.some((e) => e.key.startsWith('agenda:meeting:') && e.title === 'Leaders meeting')).toBe(true);
      const { loadDesired } = await import('../../modules/calendar/server/engine.ts');
      const { CalendarSettings } = await import('../../modules/calendar/shared/index.ts');
      const { desired } = await loadDesired(makerCtx('calendar'), CalendarSettings.parse({}), 'live');
      const keys = JSON.stringify(desired);
      expect(keys).toContain('agenda:meeting:');
      expect(keys).toContain('Taco night');
      expect(keys).toContain('Hand home');
    });

    it('meeting.changed is delivered to Calendar, which rebuilds (and answers "not connected" without Google)', async () => {
      const c = makerCtx('scheduling');
      const evId = await c.tx(async (tx) => {
        await c.events.publish(tx, 'meeting.changed', { meetingIds: [mid], reason: 'test' });
        const [e] = await tx
          .select()
          .from(eventOutbox)
          .where(eq(eventOutbox.communityId, communityId))
          .orderBy(desc(eventOutbox.occurredAt))
          .limit(1);
        return e!.id;
      });
      await kernel.dispatchEvents();
      const d = await db
        .select()
        .from(eventDelivery)
        .where(and(eq(eventDelivery.eventId, evId), eq(eventDelivery.moduleKey, 'calendar')));
      expect(d).toEqual([expect.objectContaining({ status: 'delivered', lastError: null })]);
      const { runSync } = await import('../../modules/calendar/server/engine.ts');
      expect((await runSync(makerCtx('calendar'))).status).toBe('not_connected');
    });
  });

  it('profile.summary: every module that contributes shows up for the People profile, none fails', async () => {
    const out = (await cap('profile.summary', { personId: who.Dana!.id, viewerId: maker.personId, context: 'profile' })) as {
      module: string;
    }[];
    expect(out.length).toBeGreaterThan(0);
    const mods = new Set(out.map((s) => s.module));
    // Dana is on the map, so Ministry Map must speak; sections only come from modules that exist
    expect(mods.has('ministry-map')).toBe(true);
    for (const m of mods) expect(kernel.registry.ids()).toContain(m);
  });

  it('no capability provider or event handler threw during the flows', () => {
    const failures = errors.mock.calls.filter((c) => String(c[0]).startsWith('[capability') || String(c[0]).startsWith('[event'));
    expect(failures).toEqual([]);
  });
});
