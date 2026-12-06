import { capabilityContracts, evaluateCan, evaluateCanAny, type GrantRule } from '@hct/contracts';
import {
  type ContextUser,
  type Db,
  type ModuleContext,
  type ModuleManifest,
  type ReleaseMode,
  type VerifiedLink,
  crossCommunityRead,
  crossCommunityUpdate,
} from '@hct/kernel-sdk';
import {
  and,
  asc,
  authUser,
  community,
  communityModule,
  eq,
  eventDelivery,
  eventOutbox,
  inArray,
  isNull,
  moduleRelease,
  outbox,
  person,
  sql,
} from '@hct/kernel-sdk/db';
import { ORPCError } from '@orpc/server';
import { PgBoss } from 'pg-boss';
import { type Env, deriveLinkKey, loadEnv } from './config.ts';
import { ensureUpcomingMeetings, createMeetings } from './meetings.ts';
import type { TxServices } from '@hct/kernel-sdk';
import { createDirectory } from './directory.ts';
import { createNotes } from './notes.ts';
import { createLinks, verifyLink } from './links.ts';
import { createSettings } from './settings.ts';
import { Mailer, createNotify } from './notify.ts';
import { type Feedback, createFeedback } from './feedback.ts';
import { type GithubClient, createGithubClient } from './github.ts';
import { appVersionLabel } from './version.ts';
import { loadGrants } from './access.ts';
import { type Auth, createAuth, createInviteToken, ensureDeveloperPerson, ensureFirstRun } from './identity.ts';
import { type Database, createDatabase } from './db.ts';
import { ModuleRegistry } from './registry.ts';
import { CORE_MODULES, effectiveMode, isModuleVisible, sideEffectPolicy } from './release.ts';
import { coreEmails } from './core-emails.tsx';
import { ensureDefaultStatuses, ensureLeaderGrants, findShadowedPageSlugs, seedModuleDefaults } from './communities.ts';
import { churchTimezone } from './church.ts';
import { type PageRequest, createPageAccess, createPageService, sweepPageItems } from './page.ts';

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
  readonly github: GithubClient;
  readonly feedback: Feedback;
  private boss: PgBoss | null = null;
  /** Key for signed action links, derived from APP_SECRET (never the secret itself). */
  readonly linkKey: string;

  constructor(opts: { env?: Env; modules: ModuleManifest[]; database?: Database; github?: GithubClient }) {
    this.env = opts.env ?? loadEnv();
    this.database = opts.database ?? createDatabase(this.env.DATABASE_URL);
    this.db = this.database.db;
    this.registry = new ModuleRegistry(opts.modules, coreEmails);
    this.mailer = new Mailer(this.env);
    this.linkKey = deriveLinkKey(this.env.APP_SECRET);
    this.github = opts.github ?? createGithubClient(this.env);
    this.feedback = createFeedback({
      db: this.db,
      env: this.env,
      github: this.github,
      moduleIds: () => this.registry.ids(),
      releaseModes: async () => new Map([...(await this.releaseModes())].map(([k, v]) => [k, v as string])),
      version: () => appVersionLabel(this.env),
    });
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

  /** Emails only the seeded developer / church admin person may hold. */
  reservedEmails(): string[] {
    return [this.env.DEVELOPER_EMAIL, this.env.CHURCH_ADMIN_EMAIL].filter((e): e is string => !!e).map((e) => e.trim().toLowerCase());
  }

  notifyDeps() {
    return { db: this.db, env: this.env, registry: this.registry, mailer: this.mailer };
  }

  /* ---------- startup ---------- */

  /**
   * Initialise (first run, job queue) and kick off the startup sweep IN THE BACKGROUND: call this after the HTTP server is
   * listening, so a slow sweep never delays the first request or the health check.
   */
  async start() {
    if (this.env.NODE_ENV === 'production') await this.assertRestrictedDatabaseRole();
    const invite = async (personId: string, token: string) => {
      const url = `${this.env.APP_URL}/invite/${token}`;
      // Without SMTP nobody could ever receive the email: the console is the only way in (the log is private to the operator).
      if (!this.mailer.configured) console.log(`[first-run] invite: ${url}`);
      await createNotify(this.notifyDeps(), null).send('identity.invite', { personId }, { url });
    };
    const admin = await ensureFirstRun(this.db, this.env);
    if (admin) await invite(admin.personId, admin.token);
    if (this.env.NODE_ENV === 'production') {
      const dev = await ensureDeveloperPerson(this.db, this.env);
      if (dev) await invite(dev.personId, dev.token);
    }
    await this.startBoss();
    for (const c of await findShadowedPageSlugs(this.db, this.registry))
      console.error(
        `[page address] The house church "${c.name}" has the page address "${c.slug}", which the app uses itself (a tool or a built-in page). Its page cannot be opened until a church admin changes it in Admin > House churches.`,
      );
    void this.sweep().catch((e) => console.error('[sweep]', e));
  }

  /** The app must not connect as a superuser or a BYPASSRLS role: row level security would not apply to it. */
  async assertRestrictedDatabaseRole() {
    const r = await this.database.pool.query<{ rolsuper: boolean; rolbypassrls: boolean; rolname: string }>(
      'select rolname, rolsuper, rolbypassrls from pg_roles where rolname = current_user',
    );
    const role = r.rows[0];
    if (!role || role.rolsuper || role.rolbypassrls)
      throw new Error(
        `Refusing to start: the database role "${role?.rolname}" bypasses row level security. Connect as a plain role (hct_app).`,
      );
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
    let communityId = row.p.communityId;
    if (row.c?.archivedAt) {
      // An archived house church locks its members out, but a church admin must still get in (to unarchive it).
      const grants = await loadGrants(this.db, row.p.id, null);
      if (!evaluateCan(grants, 'church.admin')) return null;
      communityId = null;
    }
    return {
      id: s.user.id,
      personId: row.p.id,
      communityId,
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

  context(o: {
    moduleId: string;
    communityId: string;
    user?: SessionUser | null;
    link?: VerifiedLink | null;
    /** The module's release mode (callers that already looked it up pass it; unknown = Develop, the safe default). */
    mode?: ReleaseMode;
    /** The HTTP request behind this context (signed-in user of any house church, signed link header, IP), for page procedures. */
    request?: PageRequest;
    /** Stand-in context for a request that is not a member of an available tool: only page procedures may run. */
    pageOnly?: boolean;
  }): ModuleContext {
    const k = this;
    const manifest = this.registry.get(o.moduleId);
    const user = o.user && o.user.communityId ? ({ ...o.user, communityId: o.user.communityId } as ContextUser) : null;
    const communityId = o.communityId;
    let grants: Promise<GrantRule[]> | null = null;
    const myGrants = () => (grants ??= user ? loadGrants(this.db, user.personId, communityId) : Promise.resolve([]));
    const notify = createNotify(this.notifyDeps(), communityId, o.moduleId);
    const dirOpts = { reservedEmails: this.reservedEmails() };
    const release = { mode: o.mode ?? effectiveMode(o.moduleId, undefined) };

    const ctx: ModuleContext = {
      moduleId: o.moduleId,
      communityId,
      user,
      link: o.link ?? null,
      now: () => new Date(),
      async community() {
        const [c] = await k.db.select().from(community).where(eq(community.id, communityId));
        return { id: communityId, name: c?.name ?? 'House Church', timezone: await churchTimezone(k.db), pageSlug: c?.pageSlug ?? '' };
      },
      log: {
        info: (...a) => console.log(`[${o.moduleId}]`, ...a),
        warn: (...a) => console.warn(`[${o.moduleId}]`, ...a),
        error: (...a) => console.error(`[${o.moduleId}]`, ...a),
      },
      async tx(fn, opts) {
        if (opts?.crossCommunity && !(manifest && crossCommunityRead(manifest)))
          throw new Error(`Module "${o.moduleId}" has not declared tenancy.crossCommunityRead`);
        if ((opts?.crossCommunityUpdate || opts?.churchAdmin) && !(manifest && crossCommunityUpdate(manifest)))
          throw new Error(`Module "${o.moduleId}" has not declared tenancy.crossCommunityUpdate`);
        if (opts?.churchAdmin && !(user && evaluateCan(await myGrants(), 'church.admin')))
          throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
        const r = await k.db.transaction(async (tx) => {
          await tx.execute(
            sql`select set_config('app.community_id', ${communityId}, true), set_config('app.cross_community', ${opts?.crossCommunity ? 'on' : 'off'}, true), set_config('app.cross_update', ${opts?.crossCommunityUpdate ? 'on' : 'off'}, true), set_config('app.church_admin', ${opts?.churchAdmin ? 'on' : 'off'}, true)`,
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
      release,
      outbox: {
        async hold(kind, payload) {
          const { subject, ...meta } = payload;
          await k.db.insert(outbox).values({ kind, moduleKey: o.moduleId, communityId, status: 'held', subject: subject ?? null, meta });
        },
      },
      inTx(tx: Db): TxServices {
        return {
          settings: createSettings(tx, o.moduleId, communityId, manifest?.settings),
          meetings: createMeetings(tx, communityId, () => notify),
          directory: createDirectory(tx, communityId, dirOpts),
          notes: createNotes(tx, communityId, user, () => ctx.can('core.notes.leaders')),
        };
      },
      notify,
      settings: createSettings(this.db, o.moduleId, communityId, manifest?.settings),
      meetings: createMeetings(this.db, communityId, () => notify),
      directory: createDirectory(this.db, communityId, dirOpts),
      notes: createNotes(this.db, communityId, user, () => ctx.can('core.notes.leaders')),
      links: createLinks(this.linkKey, this.env.APP_URL, o.moduleId),
      page: createPageService(this.db, o.moduleId, communityId),
      pageAccess: createPageAccess(k, o.moduleId, { user: o.user, ...o.request }),
      ...(o.pageOnly ? { pageOnly: true } : {}),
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
  systemContext(moduleId: string, communityId: string, mode?: ReleaseMode) {
    return this.context({ moduleId, communityId, mode });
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
          mode: visible.get(p.moduleId),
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
  private dispatching = false;
  private dispatchAgain = false;
  pokeEvents() {
    if (this.poking) return;
    this.poking = true;
    setTimeout(() => {
      this.poking = false;
      this.dispatchEvents().catch((e) => console.error('[events]', e));
    }, 0);
  }

  static readonly MAX_EVENT_ATTEMPTS = 5;

  /**
   * Deliver pending events, oldest first, to every module that handles them, tracking each (event, module) in `event_delivery`:
   * Live and Test modules get the handler called (a failure is retried on the next pass, up to MAX_EVENT_ATTEMPTS, then dead-lettered);
   * a module in Develop is held (recorded, Dev outbox) and replayed once it is released. Modules switched off for the house church are skipped.
   */
  async dispatchEvents() {
    if (this.dispatching) {
      this.dispatchAgain = true;
      return;
    }
    this.dispatching = true;
    try {
      do {
        this.dispatchAgain = false;
        await this.dispatchPass();
      } while (this.dispatchAgain);
    } finally {
      this.dispatching = false;
    }
  }

  private async dispatchPass() {
    const modes = await this.releaseModes();
    const pending = await this.db
      .select()
      .from(eventOutbox)
      .where(isNull(eventOutbox.dispatchedAt))
      .orderBy(asc(eventOutbox.occurredAt), asc(eventOutbox.id))
      .limit(100);
    const enabledCache = new Map<string, Map<string, boolean>>();
    const enabledFor = async (cid: string) => {
      const hit = enabledCache.get(cid);
      if (hit) return hit;
      const fresh = await this.enabledIn(cid);
      enabledCache.set(cid, fresh);
      return fresh;
    };
    const existing = pending.length
      ? await this.db
          .select()
          .from(eventDelivery)
          .where(
            inArray(
              eventDelivery.eventId,
              pending.map((e) => e.id),
            ),
          )
      : [];
    for (const ev of pending) {
      const enabled = await enabledFor(ev.communityId);
      let complete = true;
      for (const m of this.registry.modules.values()) {
        const h = m.on?.[ev.type];
        if (!h || !(CORE_MODULES.has(m.id) || enabled.get(m.id) === true)) continue;
        const prior = existing.find((d) => d.eventId === ev.id && d.moduleKey === m.id);
        if (prior && (prior.status === 'delivered' || prior.status === 'dead' || prior.status === 'held')) continue;
        const mode = effectiveMode(m.id, modes.get(m.id));
        if (mode === 'develop') {
          await this.db.insert(eventDelivery).values({ eventId: ev.id, moduleKey: m.id, status: 'held' }).onConflictDoNothing();
          await this.db.insert(outbox).values({
            kind: 'job',
            moduleKey: m.id,
            communityId: ev.communityId,
            status: 'held',
            subject: `event:${ev.type}`,
            meta: { note: 'Develop mode: event held until released', eventId: ev.id },
          });
          continue;
        }
        const ok = await this.deliver(ev, m.id, h, mode, prior?.attempts ?? 0);
        if (!ok) complete = false;
      }
      if (complete) await this.db.update(eventOutbox).set({ dispatchedAt: new Date() }).where(eq(eventOutbox.id, ev.id));
    }
    await this.replayHeldEvents(modes);
  }

  /** Run one handler and record the outcome. Returns false when it failed and will be retried. */
  private async deliver(
    ev: typeof eventOutbox.$inferSelect,
    moduleId: string,
    handler: NonNullable<ModuleManifest['on']>[string],
    mode: ReleaseMode,
    priorAttempts: number,
  ): Promise<boolean> {
    const record = (status: 'delivered' | 'failed' | 'dead', attempts: number, lastError: string | null) =>
      this.db
        .insert(eventDelivery)
        .values({ eventId: ev.id, moduleKey: moduleId, status, attempts, lastError })
        .onConflictDoUpdate({
          target: [eventDelivery.eventId, eventDelivery.moduleKey],
          set: { status, attempts, lastError, updatedAt: new Date() },
        });
    try {
      await handler(
        { id: ev.id, type: ev.type, communityId: ev.communityId, occurredAt: ev.occurredAt, actor: ev.actor, payload: ev.payload },
        this.systemContext(moduleId, ev.communityId, mode),
      );
      await record('delivered', priorAttempts + 1, null);
      return true;
    } catch (e) {
      const attempts = priorAttempts + 1;
      const dead = attempts >= Kernel.MAX_EVENT_ATTEMPTS;
      console.error(`[event ${ev.type}] ${moduleId} failed (attempt ${attempts}${dead ? ', giving up' : ''})`, e);
      await record(dead ? 'dead' : 'failed', attempts, String(e)).catch(() => {});
      return dead;
    }
  }

  /** Events held while a module was in Develop are delivered once it is in Test or Live. */
  private async replayHeldEvents(modes: Map<string, ReleaseMode>) {
    const held = await this.db
      .select()
      .from(eventDelivery)
      .where(inArray(eventDelivery.status, ['held', 'failed']))
      .limit(200);
    for (const d of held) {
      const m = this.registry.get(d.moduleKey);
      if (!m || effectiveMode(m.id, modes.get(m.id)) === 'develop') continue;
      const [ev] = await this.db.select().from(eventOutbox).where(eq(eventOutbox.id, d.eventId));
      const h = ev && m.on?.[ev.type];
      if (!ev?.dispatchedAt || !h) continue; // events still being delivered are handled by the main pass
      const enabled = await this.enabledIn(ev.communityId);
      if (!(CORE_MODULES.has(m.id) || enabled.get(m.id) === true)) continue;
      await this.deliver(ev, m.id, h, effectiveMode(m.id, modes.get(m.id)), d.attempts);
    }
  }

  /* ---------- jobs: idempotent sweeps ---------- */

  private async startBoss() {
    try {
      // A plain app role cannot create schemas: the migration step pre-creates `pgboss` (owned by the app role).
      const { rows } = await this.database.pool.query("select 1 from pg_namespace where nspname = 'pgboss'");
      const boss = new PgBoss({ connectionString: this.env.DATABASE_URL, createSchema: rows.length === 0 });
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
    await def.job.sweep(this.systemContext(moduleId, communityId, mode), now);
  }

  /**
   * Run every sweep for every active community. Called on startup and by POST /internal/wake (hourly). Safe to run twice;
   * a Postgres advisory lock makes overlapping runs (startup + wake, or two machines) skip instead of doubling up.
   * Returns false when another run holds the lock.
   */
  async sweep(now = new Date()): Promise<boolean> {
    const client = await this.database.pool.connect();
    try {
      const got = await client.query<{ ok: boolean }>('select pg_try_advisory_lock(7240001) as ok');
      if (!got.rows[0]?.ok) return false;
      try {
        await this.sweepAll(now);
      } finally {
        await client.query('select pg_advisory_unlock(7240001)').catch(() => {});
      }
      return true;
    } finally {
      client.release();
    }
  }

  private async sweepAll(now: Date) {
    const communities = await this.db.select().from(community).where(isNull(community.archivedAt));
    for (const c of communities) {
      try {
        await seedModuleDefaults(this.db, this.registry, c.id);
      } catch (e) {
        console.error('[sweep seed]', e);
      }
      await ensureDefaultStatuses(this.db, c.id).catch((e) => console.error('[sweep statuses]', e));
      await ensureLeaderGrants(this.db, c.id).catch((e) => console.error('[sweep leader grants]', e));
      try {
        await ensureUpcomingMeetings(this.db, c.id, now);
      } catch (e) {
        console.error('[sweep meetings]', e);
      }
      await sweepPageItems(this.db, c.id, now).catch((e) => console.error('[sweep page]', e));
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
    await this.feedback.sweep(now).catch((e) => console.error('[sweep feedback]', e));
    await this.dispatchEvents().catch((e) => console.error('[events]', e));
  }

  /** Can a signed link for this module be used in this house church? Needs the module switched on and in Test or Live (not Develop). */
  async linkModuleAvailable(communityId: string, moduleId: string): Promise<boolean> {
    if (!this.registry.get(moduleId)) return false;
    const [modes, enabled] = await Promise.all([this.releaseModes(), this.enabledIn(communityId)]);
    return (CORE_MODULES.has(moduleId) || enabled.get(moduleId) === true) && effectiveMode(moduleId, modes.get(moduleId)) !== 'develop';
  }

  verifyLink(token: string) {
    return verifyLink(this.linkKey, token);
  }
  createInvite(personId: string) {
    return createInviteToken(this.db, personId);
  }
}
