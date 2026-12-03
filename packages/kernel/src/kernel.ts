import { capabilityContracts, evaluateCan, evaluateCanAny, type GrantRule } from '@hct/contracts';
import {
  type ContextUser,
  type Db,
  type ModuleContext,
  type ModuleManifest,
  type ReleaseMode,
  type VerifiedLink,
  crossCommunityRead,
} from '@hct/kernel-sdk';
import { and, authUser, community, communityModule, eq, eventOutbox, isNull, moduleRelease, outbox, person, sql } from '@hct/kernel-sdk/db';
import { ORPCError } from '@orpc/server';
import { PgBoss } from 'pg-boss';
import { type Env, loadEnv } from './config.ts';
import { ensureUpcomingMeetings, createMeetings } from './meetings.ts';
import { createDirectory } from './directory.ts';
import { createNotes } from './notes.ts';
import { createLinks, verifyLink } from './links.ts';
import { createSettings } from './settings.ts';
import { Mailer, createNotify } from './notify.ts';
import { loadGrants } from './access.ts';
import { type Auth, createAuth, createInviteToken, ensureFirstRun } from './identity.ts';
import { type Database, createDatabase } from './db.ts';
import { ModuleRegistry } from './registry.ts';
import { effectiveMode, isModuleVisible, sideEffectPolicy } from './release.ts';
import { coreEmails } from './core-emails.tsx';
import { ensureDefaultStatuses, seedModuleDefaults } from './communities.ts';

/** A signed-in user as the kernel sees them (community may be null for a church admin not yet in a house church). */
export interface SessionUser extends Omit<ContextUser, 'communityId'> {
  communityId: string | null;
}

export class Kernel {
  readonly env: Env;
  readonly database: Database;
  readonly db: Db;
  readonly registry: ModuleRegistry;
  readonly mailer: Mailer;
  readonly auth: Auth;
  private boss: PgBoss | null = null;

  constructor(opts: { env?: Env; modules: ModuleManifest[]; database?: Database }) {
    this.env = opts.env ?? loadEnv();
    this.database = opts.database ?? createDatabase(this.env.DATABASE_URL);
    this.db = this.database.db;
    this.registry = new ModuleRegistry(opts.modules, coreEmails);
    this.mailer = new Mailer(this.env);
    this.auth = createAuth(this.db, this.env, {
      sendReset: async (personId, email, name, url) => {
        if (!personId) return;
        const [p] = await this.db.select().from(person).where(eq(person.id, personId));
        await createNotify(this.notifyDeps(), p?.communityId ?? null).send('identity.password_reset', { personId }, { url });
        void email;
        void name;
      },
    });
  }

  notifyDeps() {
    return { db: this.db, env: this.env, registry: this.registry, mailer: this.mailer };
  }

  /* ---------- startup ---------- */

  async start() {
    await ensureFirstRun(this.db, this.env).then(async (r) => {
      if (r) {
        const url = `${this.env.APP_URL}/invite/${r.token}`;
        console.log(`[first-run] church admin invite: ${url}`);
        await createNotify(this.notifyDeps(), null).send('identity.invite', { personId: r.personId }, { url });
      }
    });
    await this.startBoss();
    await this.sweep();
  }

  async stop() {
    await this.boss?.stop({ graceful: false }).catch(() => {});
    await this.database.pool.end();
  }

  /* ---------- sessions ---------- */

  async sessionFromHeaders(headers: Headers): Promise<SessionUser | null> {
    const s = await this.auth.api.getSession({ headers });
    if (!s) return null;
    const [row] = await this.db
      .select({ p: person, c: community })
      .from(authUser)
      .innerJoin(person, eq(person.id, authUser.personId))
      .leftJoin(community, eq(community.id, person.communityId))
      .where(eq(authUser.id, s.user.id));
    if (!row || row.p.archivedAt) return null;
    if (row.c?.archivedAt) return null;
    return {
      id: s.user.id,
      personId: row.p.id,
      communityId: row.p.communityId,
      name: `${row.p.firstName} ${row.p.lastName}`,
      email: s.user.email,
      isDeveloper: !!this.env.DEVELOPER_EMAIL && s.user.email.toLowerCase() === this.env.DEVELOPER_EMAIL.toLowerCase(),
    };
  }

  /* ---------- availability ---------- */

  async releaseModes(): Promise<Map<string, ReleaseMode>> {
    return new Map((await this.db.select().from(moduleRelease)).map((r) => [r.module, r.mode]));
  }
  async enabledIn(communityId: string): Promise<Map<string, boolean>> {
    return new Map(
      (await this.db.select().from(communityModule).where(eq(communityModule.communityId, communityId))).map((r) => [
        r.moduleKey,
        r.enabled,
      ]),
    );
  }
  /** Module ids visible in a community for a viewer (release + house church switch; not permissions). */
  async visibleModules(communityId: string, isDeveloper: boolean): Promise<Map<string, ReleaseMode>> {
    const [modes, enabled] = await Promise.all([this.releaseModes(), this.enabledIn(communityId)]);
    const out = new Map<string, ReleaseMode>();
    for (const id of this.registry.ids()) {
      if (isModuleVisible({ moduleId: id, mode: modes.get(id), enabled: enabled.get(id), isDeveloper }))
        out.set(id, effectiveMode(id, modes.get(id)));
    }
    return out;
  }

  /* ---------- contexts ---------- */

  context(o: { moduleId: string; communityId: string; user?: SessionUser | null; link?: VerifiedLink | null }): ModuleContext {
    const k = this;
    const manifest = this.registry.get(o.moduleId);
    const user = o.user && o.user.communityId ? ({ ...o.user, communityId: o.user.communityId } as ContextUser) : null;
    const communityId = o.communityId;
    let grants: Promise<GrantRule[]> | null = null;
    const myGrants = () => (grants ??= user ? loadGrants(this.db, user.personId, communityId) : Promise.resolve([]));
    const notify = createNotify(this.notifyDeps(), communityId);

    const ctx: ModuleContext = {
      moduleId: o.moduleId,
      communityId,
      user,
      link: o.link ?? null,
      now: () => new Date(),
      async community() {
        const [c] = await k.db.select().from(community).where(eq(community.id, communityId));
        return { id: communityId, name: c?.name ?? 'House Church', timezone: c?.timezone ?? 'America/Chicago' };
      },
      log: {
        info: (...a) => console.log(`[${o.moduleId}]`, ...a),
        warn: (...a) => console.warn(`[${o.moduleId}]`, ...a),
        error: (...a) => console.error(`[${o.moduleId}]`, ...a),
      },
      async tx(fn, opts) {
        if (opts?.crossCommunity && !(manifest && crossCommunityRead(manifest)))
          throw new Error(`Module "${o.moduleId}" has not declared tenancy.crossCommunityRead`);
        const r = await k.db.transaction(async (tx) => {
          await tx.execute(
            sql`select set_config('app.community_id', ${communityId}, true), set_config('app.cross_community', ${opts?.crossCommunity ? 'on' : 'off'}, true)`,
          );
          return fn(tx as unknown as Db);
        });
        k.pokeEvents();
        return r;
      },
      async can(permission, scope) {
        return user ? evaluateCan(await myGrants(), permission, scope) : false;
      },
      async canAny(permission) {
        return user ? evaluateCanAny(await myGrants(), permission) : false;
      },
      async assertCan(permission, scope) {
        if (!(await ctx.can(permission, scope))) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      },
      async personCan(personId, permission, scope) {
        return evaluateCan(await loadGrants(k.db, personId, communityId), permission, scope);
      },
      capabilities: {
        async call(name, input) {
          const results = await k.callCapability(name, input, ctx, user?.isDeveloper ?? false);
          return (results[0] ?? null) as never;
        },
        async callAll(name, input) {
          return (await k.callCapability(name, input, ctx, user?.isDeveloper ?? false)).flat() as never;
        },
      },
      notify,
      settings: createSettings(this.db, o.moduleId, communityId, manifest?.settings),
      meetings: createMeetings(this.db, communityId, () => notify),
      directory: createDirectory(this.db, communityId),
      notes: createNotes(this.db, communityId, user, () => ctx.can('core.notes.leaders')),
      links: createLinks(this.env.APP_SECRET, this.env.APP_URL, o.moduleId),
      jobs: { enqueue: (key, opts) => k.enqueueJob(o.moduleId, key, communityId, opts?.startAfterSeconds) },
      events: {
        async publish(tx, type, payload, actor) {
          await tx.insert(eventOutbox).values({ type, communityId, actor: actor ?? null, payload: payload as never });
        },
      },
    };
    return ctx;
  }

  /** Context for jobs/event handlers: no user. */
  systemContext(moduleId: string, communityId: string) {
    return this.context({ moduleId, communityId });
  }

  /* ---------- capabilities ---------- */

  async callCapability(name: string, input: unknown, caller: ModuleContext, isDeveloper: boolean): Promise<unknown[]> {
    const contract = capabilityContracts[name as keyof typeof capabilityContracts];
    if (!contract) throw new Error(`Unknown capability "${name}"`);
    const parsed = contract.input.parse(input);
    const visible = await this.visibleModules(caller.communityId, isDeveloper);
    const out: unknown[] = [];
    for (const p of this.registry.providers(name)) {
      if (!visible.has(p.moduleId)) continue;
      try {
        const pctx = this.context({
          moduleId: p.moduleId,
          communityId: caller.communityId,
          user: caller.user ? ({ ...caller.user } as SessionUser) : null,
        });
        out.push(contract.output.parse(await p.fn(parsed, pctx)));
      } catch (e) {
        console.error(`[capability ${name}] provider ${p.moduleId} failed`, e);
      }
      if (!contract.multi && out.length) break;
    }
    return out;
  }

  /* ---------- events ---------- */

  private poking = false;
  pokeEvents() {
    if (this.poking) return;
    this.poking = true;
    setTimeout(() => {
      this.poking = false;
      this.dispatchEvents().catch((e) => console.error('[events]', e));
    }, 0);
  }

  async dispatchEvents() {
    const pending = await this.db.select().from(eventOutbox).where(isNull(eventOutbox.dispatchedAt)).limit(100);
    for (const ev of pending) {
      const visible = await this.visibleModules(ev.communityId, false);
      let ok = true;
      for (const m of this.registry.modules.values()) {
        const h = m.on?.[ev.type];
        if (!h || !visible.has(m.id)) continue;
        try {
          await h(
            { id: ev.id, type: ev.type, communityId: ev.communityId, occurredAt: ev.occurredAt, actor: ev.actor, payload: ev.payload },
            this.systemContext(m.id, ev.communityId),
          );
        } catch (e) {
          ok = false;
          console.error(`[event ${ev.type}] ${m.id} failed`, e);
        }
      }
      if (ok) await this.db.update(eventOutbox).set({ dispatchedAt: new Date() }).where(eq(eventOutbox.id, ev.id));
    }
  }

  /* ---------- jobs: idempotent sweeps ---------- */

  private async startBoss() {
    try {
      const boss = new PgBoss(this.env.DATABASE_URL);
      boss.on('error', (e) => console.error('[pg-boss]', e));
      await boss.start();
      for (const { moduleId, job } of this.registry.jobs()) {
        const queue = `${moduleId}.${job.key}`;
        await boss.createQueue(queue);
        await boss.work<{ communityId: string }>(queue, async (jobs) => {
          for (const j of jobs) await this.runSweep(moduleId, job.key, j.data.communityId, new Date());
        });
      }
      this.boss = boss;
    } catch (e) {
      console.warn('[pg-boss] not started; jobs.enqueue will run inline', e);
    }
  }

  async enqueueJob(moduleId: string, key: string, communityId: string, startAfterSeconds?: number) {
    if (this.boss) await this.boss.send(`${moduleId}.${key}`, { communityId }, startAfterSeconds ? { startAfter: startAfterSeconds } : {});
    else await this.runSweep(moduleId, key, communityId, new Date());
  }

  async runSweep(moduleId: string, key: string, communityId: string, now: Date) {
    const def = this.registry.jobs().find((j) => j.moduleId === moduleId && j.job.key === key);
    if (!def) return;
    const [rel] = await this.db.select().from(moduleRelease).where(eq(moduleRelease.module, moduleId));
    const mode = effectiveMode(moduleId, rel?.mode);
    if (sideEffectPolicy(mode) === 'hold') {
      const since = new Date(now.getTime() - 24 * 3600 * 1000);
      const recent = await this.db
        .select({ id: outbox.id })
        .from(outbox)
        .where(
          and(
            eq(outbox.kind, 'job'),
            eq(outbox.moduleKey, moduleId),
            eq(outbox.communityId, communityId),
            sql`${outbox.subject} = ${key}`,
            sql`${outbox.createdAt} > ${since}`,
          ),
        )
        .limit(1);
      if (!recent.length)
        await this.db.insert(outbox).values({
          kind: 'job',
          moduleKey: moduleId,
          communityId,
          status: 'held',
          subject: key,
          meta: { note: 'Develop mode: sweep not run' },
        });
      return;
    }
    await def.job.sweep(this.systemContext(moduleId, communityId), now);
  }

  /** Run every sweep for every active community. Called on startup and by POST /internal/wake (hourly). Safe to run twice. */
  async sweep(now = new Date()) {
    const communities = await this.db.select().from(community).where(isNull(community.archivedAt));
    for (const c of communities) {
      await seedModuleDefaults(this.db, this.registry, c.id);
      await ensureDefaultStatuses(this.db, c.id);
      try {
        await ensureUpcomingMeetings(this.db, c.id, now);
      } catch (e) {
        console.error('[sweep meetings]', e);
      }
      const enabled = await this.enabledIn(c.id);
      for (const { moduleId, job } of this.registry.jobs()) {
        if (enabled.get(moduleId) !== true) continue;
        try {
          await this.runSweep(moduleId, job.key, c.id, now);
        } catch (e) {
          console.error(`[sweep ${moduleId}.${job.key}]`, e);
        }
      }
    }
    await this.dispatchEvents().catch((e) => console.error('[events]', e));
  }

  verifyLink(token: string) {
    return verifyLink(this.env.APP_SECRET, token);
  }
  createInvite(personId: string) {
    return createInviteToken(this.db, personId);
  }
}
