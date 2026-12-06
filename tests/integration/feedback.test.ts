/**
 * Problem reports: who may send, limits, GitHub sending and retrying (with a fake fetch), the /f/ screenshot route and the sweep.
 * Needs DATABASE_URL (run `bun run db:push` first).
 */
import { generateKeyPairSync } from 'node:crypto';
import { Kernel, createCommunity, createGithubClient, kernelRouter, loadEnv, TOO_MANY_REPORTS } from '@hct/kernel';
import type { SessionUser } from '@hct/kernel';
import { type Db, defineModule } from '@hct/kernel-sdk';
import { community, eq, feedbackReport, person } from '@hct/kernel-sdk/db';
import { call } from '@orpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../apps/server/src/app.ts';

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const ready = url
  ? await new pg.Pool({ connectionString: url, max: 1 }).query('select 1 from core.feedback_report limit 0').then(
      () => true,
      () => false,
    )
  : false;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;

/** A GitHub that answers like the real one, and records what it was asked. `issues` decides each issue request. */
function fakeGithub(issues: (n: number, issue: { body: string }) => Response | Promise<Response>) {
  const calls: { url: string; body: unknown }[] = [];
  /** Issues that exist on the fake GitHub, as the search for an earlier try sees them. */
  const existing: { number: number; body: string }[] = [];
  let issueCount = 0;
  const f = vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.includes('access_tokens'))
      return Response.json({ token: 't', expires_at: new Date(Date.now() + 3600_000).toISOString() }, { status: 201 });
    if (url.endsWith('/labels')) return new Response('{}', { status: 201 });
    if (init?.method === 'GET' || !init?.method) return Response.json(existing);
    const res = await issues(++issueCount, body as { body: string });
    return res;
  }) as unknown as typeof fetch;
  return {
    fetch: f,
    calls,
    existing,
    issueCalls: () => calls.filter((c) => c.url.endsWith('/issues') && c.body),
    searches: () => calls.filter((c) => c.url.includes('/issues?')),
  };
}
const env = { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: pem, GITHUB_APP_INSTALLATION_ID: '2', GITHUB_REPO: 'o/r' };

const tool = defineModule({ id: 'fbtool', permissions: { 'fbtool.access': { label: 'Use it' } } });
const context = {
  path: '/fbtool/x',
  route: '/fbtool/$id',
  moduleId: 'fbtool',
  toolName: 'Feedback tool',
  toolHue: 'violet' as const,
  viewport: { w: 390, h: 844 },
  theme: 'light' as const,
  reducedMotion: false,
  pwa: false,
  userAgent: 'Mozilla/5.0 (iPhone) Version/18.0 Safari/604.1',
  errors: [],
};
const input = (over: Record<string, unknown> = {}) => ({ kind: 'bug' as const, body: 'The button does nothing at all.', context, ...over });
// smallest thing that starts like a JPEG
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const devEmail = `dev-${Math.random().toString(16).slice(2, 8)}@t.example`;

describe.skipIf(!ready)('feedback reports', () => {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const db = drizzle(pool) as unknown as Db;
  const base = { DATABASE_URL: url!, APP_SECRET: 'x'.repeat(40), APP_URL: 'http://localhost:3999', DEVELOPER_EMAIL: devEmail };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});

  vi.spyOn(console, 'log').mockImplementation(() => {});

  const kernelWith = (gh?: ReturnType<typeof fakeGithub>) =>
    new Kernel({
      env: loadEnv(base),
      modules: [tool],
      database: { pool, db },
      github: createGithubClient(gh ? env : {}, gh ? { fetch: gh.fetch } : {}),
    });
  const plain = kernelWith();
  let communityId = '';
  let member: SessionUser;
  let other: SessionUser;
  let dev: SessionUser;
  const asUser = (p: typeof person.$inferSelect, extra: Partial<SessionUser> = {}): SessionUser => ({
    id: `auth-${p.id}`,
    personId: p.id,
    communityId: p.communityId,
    name: `${p.firstName} ${p.lastName}`,
    email: p.email!,
    isDeveloper: false,
    ...extra,
  });
  const submit = (k: Kernel, user: SessionUser | null, i: object = input()) =>
    call(kernelRouter.feedback.submit, i as never, { context: { kernel: k, user } as never });
  const rows = (personId: string) =>
    db.select().from(feedbackReport).where(eq(feedbackReport.personId, personId)).orderBy(feedbackReport.id);

  beforeAll(async () => {
    const made = await createCommunity(db, plain.registry, {
      name: 'Feedback Church',
      modules: ['fbtool'],
      admins: [{ firstName: 'Ada', lastName: 'Admin', email: `ada-${Math.random().toString(16).slice(2)}@t.example` }],
    });
    communityId = made.communityId;
    const mk = async (first: string, email: string) =>
      (await db.insert(person).values({ communityId, firstName: first, lastName: 'Tester', email }).returning())[0]!;
    const tag = Math.random().toString(16).slice(2, 8);
    member = asUser(await mk('Jordan', `jordan-${tag}@t.example`));
    other = asUser(await mk('Sam', `sam-${tag}@t.example`));
    dev = asUser(await mk('Dev', devEmail), { isDeveloper: true });
  });
  afterAll(async () => {
    await db.delete(feedbackReport).where(eq(feedbackReport.communityId, communityId));
    await db.delete(person).where(eq(person.communityId, communityId));
    await db.delete(community).where(eq(community.id, communityId));
    await pool.end();
  });

  it('refuses a signed-out visitor', async () => {
    await expect(submit(plain, null)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses a signed-in person who is not in a house church', async () => {
    await expect(submit(plain, { ...member, communityId: null })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('does not trust the browser for a known tool name, and cleans it for the rest', async () => {
    const gh = fakeGithub((n) => Response.json({ number: 700 + n }, { status: 201 }));
    const k = kernelWith(gh);
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
    await submit(k, dev, input({ context: { ...context, toolName: '](http://evil) @all' } }));
    await submit(k, dev, input({ context: { ...context, moduleId: undefined, toolName: '](http://evil) @all' } }));
    const [a, b] = await rows(dev.personId);
    expect((a!.context as { tool: { name: string } }).tool.name).toBe('Fbtool');
    expect((b!.context as { tool: { name: string } }).tool.name).toBe('http evil all');
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
  });

  it('checks the text and the picture', async () => {
    await expect(submit(plain, member, input({ body: 'short' }))).rejects.toThrow();
    await expect(submit(plain, member, input({ body: 'x'.repeat(5001) }))).rejects.toThrow();
    await expect(submit(plain, member, input({ image: Buffer.from('GIF89a not a jpeg').toString('base64') }))).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    const big = Buffer.concat([jpeg, Buffer.alloc(1.5 * 1024 * 1024)]);
    await expect(submit(plain, member, input({ image: big.toString('base64') }))).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(await rows(member.personId)).toHaveLength(0);
  });

  it('saves the report when GitHub is not set up, with the server-derived reporter, role and church', async () => {
    const r = await submit(plain, member, input({ image: jpeg.toString('base64') }));
    expect(r.firstName).toBe('Jordan');
    const [row] = await rows(member.personId);
    expect(row).toMatchObject({ status: 'saved', attempts: 0, kind: 'bug', issueNumber: null });
    expect(row!.screenshotKey).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(row!.context).toMatchObject({
      from: 'Jordan T.',
      role: 'member',
      church: 'Feedback Church',
      tool: { id: 'fbtool', name: 'Fbtool' },
    });
  });

  it('files an issue right away when GitHub answers, without the email', async () => {
    const gh = fakeGithub((n) => Response.json({ number: 100 + n }, { status: 201 }));
    const k = kernelWith(gh);
    await submit(k, other, input({ kind: 'idea' }));
    const [row] = await rows(other.personId);
    expect(row).toMatchObject({ status: 'sent', issueNumber: 101, attempts: 1 });
    const issue = gh.issueCalls()[0]!.body as { title: string; body: string; labels: string[] };
    expect(issue.title).toBe('[Fbtool] The button does nothing at all.');
    expect(issue.labels).toEqual(['feedback', 'idea', 'tool:fbtool']);
    expect(issue.body).toContain('Sam T. (member, Feedback Church)');
    expect(JSON.stringify(gh.calls)).not.toContain(other.email);
    // the tool label got the tool's hue
    expect(gh.calls.find((c) => (c.body as { name?: string })?.name === 'tool:fbtool')!.body).toMatchObject({ color: '6b3fa6' });
  });

  it('allows 10 reports per person per day, but not for the developer', async () => {
    const [first] = await rows(member.personId);
    await db.insert(feedbackReport).values(
      Array.from({ length: 8 }, () => ({
        communityId,
        personId: member.personId,
        kind: 'idea' as const,
        body: 'filler filler filler',
        context: first!.context,
      })),
    );
    await submit(plain, member); // the 10th
    await expect(submit(plain, member)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS', message: TOO_MANY_REPORTS });
    for (let i = 0; i < 12; i++) await submit(plain, dev);
    expect(await rows(dev.personId)).toHaveLength(12);
  });

  it('keeps a report saved past 50 GitHub issues a day, and the sweep sends it later', async () => {
    const [first] = await rows(member.personId);
    await db.insert(feedbackReport).values(
      Array.from({ length: 50 }, () => ({
        communityId,
        personId: other.personId,
        kind: 'bug' as const,
        body: 'already sent filler',
        context: first!.context,
        status: 'sent' as const,
        sentAt: new Date(),
      })),
    );
    const gh = fakeGithub((n) => Response.json({ number: 500 + n }, { status: 201 }));
    const k = kernelWith(gh);
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
    await submit(k, dev, input({ body: 'This one is past the daily cap.' }));
    const [row] = await rows(dev.personId);
    expect(row!.status).toBe('saved');
    expect(gh.issueCalls()).toHaveLength(0);
    // a day later the cap has room again
    await k.feedback.sweep(new Date(Date.now() + 25 * 3600_000));
    expect((await rows(dev.personId))[0]).toMatchObject({ status: 'sent', issueNumber: expect.any(Number) });
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, other.personId));
  });

  it('retries a failed send on the sweep, gives up after 5 tries, and Retry starts over', async () => {
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
    let healthy = false;
    const gh = fakeGithub((n) => (healthy ? Response.json({ number: 900 + n }) : new Response('nope', { status: 502 })));
    const k = kernelWith(gh);
    await submit(k, dev);
    const get = async () => (await rows(dev.personId))[0]!;
    expect(await get()).toMatchObject({ status: 'saved', attempts: 1, error: 'GitHub issue request failed (502)' });
    const later = () => new Date(Date.now() + 10 * 60_000);
    for (const n of [2, 3, 4]) {
      await k.feedback.sweep(later());
      expect(await get()).toMatchObject({ status: 'saved', attempts: n });
    }
    await k.feedback.sweep(later());
    expect(await get()).toMatchObject({ status: 'failed', attempts: 5 });
    await k.feedback.sweep(later()); // failed reports are left alone
    expect(gh.issueCalls()).toHaveLength(5);

    healthy = true;
    const id = (await get()).id;
    expect(await k.feedback.retry(id)).toMatchObject({ status: 'sent' });
    expect(await get()).toMatchObject({ status: 'sent', attempts: 1, error: null });
    await expect(k.feedback.retry(id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('does not file a report twice when the first try reached GitHub but timed out', async () => {
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
    let lost = true;
    const gh = fakeGithub((n, issue) => {
      if (!lost) return Response.json({ number: 800 + n }, { status: 201 });
      // GitHub files the issue, but the answer never makes it back
      gh.existing.push({ number: 777, body: issue.body });
      throw new DOMException('timed out', 'TimeoutError');
    });
    const k = kernelWith(gh);
    await submit(k, dev);
    expect(await rows(dev.personId)).toMatchObject([{ status: 'saved', attempts: 1, attemptingAt: null }]);
    lost = false;
    await k.feedback.sweep(new Date(Date.now() + 10 * 60_000));
    expect(await rows(dev.personId)).toMatchObject([{ status: 'sent', issueNumber: 777 }]);
    expect(gh.issueCalls()).toHaveLength(1);
    expect(gh.searches()[0]!.url).toContain('labels=feedback');
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
  });

  it('stops the sweep at the first timeout, and Retry refuses a send that is still running', async () => {
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
    const gh = fakeGithub(() => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    const k = kernelWith(gh);
    const [first] = await rows(member.personId);
    const old = new Date(Date.now() - 10 * 60_000);
    await db.insert(feedbackReport).values(
      Array.from({ length: 3 }, () => ({
        communityId,
        personId: dev.personId,
        kind: 'bug' as const,
        body: 'waiting for GitHub',
        context: first!.context,
        createdAt: old,
      })),
    );
    await k.feedback.sweep();
    expect(gh.issueCalls()).toHaveLength(1);
    const [r1, r2] = await rows(dev.personId);
    expect([r1!.attempts, r2!.attempts]).toEqual([1, 0]);

    await db.update(feedbackReport).set({ attemptingAt: new Date() }).where(eq(feedbackReport.id, r2!.id));
    await expect(k.feedback.retry(r2!.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
  });

  it('never goes over 50 issues a day when sends run at the same time', async () => {
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
    const [first] = await rows(member.personId);
    // other tests in this run (and earlier runs) have sent issues in the last day too: fill up to 48 in total
    const sentToday = (
      await pool.query(`select count(*)::int as n from core.feedback_report where status = 'sent' and sent_at > now() - interval '1 day'`)
    ).rows[0].n as number;
    await db.insert(feedbackReport).values(
      Array.from({ length: 48 - sentToday }, () => ({
        communityId,
        personId: other.personId,
        kind: 'bug' as const,
        body: 'already sent filler',
        context: first!.context,
        status: 'sent' as const,
        sentAt: new Date(),
      })),
    );
    const gh = fakeGithub((n) => Response.json({ number: 1000 + n }, { status: 201 }));
    const k = kernelWith(gh);
    await Promise.all(Array.from({ length: 5 }, () => submit(k, dev)));
    expect(gh.issueCalls()).toHaveLength(2);
    expect((await rows(dev.personId)).filter((r) => r.status === 'saved')).toHaveLength(3);
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, other.personId));
    await db.delete(feedbackReport).where(eq(feedbackReport.personId, dev.personId));
  });

  it('only the developer sees the list, with reporter email', async () => {
    await expect(call(kernelRouter.developer.feedback, {}, { context: { kernel: plain, user: member } as never })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      call(kernelRouter.developer.feedbackRetry, { id: 1 }, { context: { kernel: plain, user: member } as never }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const r = await call(kernelRouter.developer.feedback, {}, { context: { kernel: plain, user: dev } as never });
    expect(r.github.configured).toBe(false);
    expect(r.reports.find((x) => x.reporterEmail === member.email)).toBeTruthy();
    expect(r.reports[0]!.id).toBeGreaterThan(r.reports.at(-1)!.id);
  });

  it('sweep deletes screenshots older than 90 days', async () => {
    const [row] = (await rows(member.personId)).filter((r) => r.screenshotKey);
    const old = new Date(Date.now() - 91 * 86400_000);
    await db.update(feedbackReport).set({ createdAt: old }).where(eq(feedbackReport.id, row!.id));
    await plain.feedback.sweep();
    const [after] = await db.select().from(feedbackReport).where(eq(feedbackReport.id, row!.id));
    expect(after).toMatchObject({ screenshot: null, screenshotKey: null });
  });

  it('serves a screenshot at /f/<key>.jpg and nothing else', async () => {
    await submit(plain, other, input({ image: jpeg.toString('base64') }));
    const [row] = (await rows(other.personId)).filter((r) => r.screenshotKey);
    const app = createApp(plain);
    const ok = await app.request(`/f/${row!.screenshotKey}.jpg`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('image/jpeg');
    expect(ok.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(ok.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(Buffer.from(await ok.arrayBuffer()).equals(jpeg)).toBe(true);
    for (const p of [`/f/${row!.screenshotKey}`, `/f/${row!.screenshotKey}.png`, '/f/short.jpg', `/f/${'A'.repeat(22)}.jpg`])
      expect((await app.request(p)).status).toBe(404);
    const health = await (await app.request('/health')).json();
    expect(health).toMatchObject({ ok: true, version: expect.any(String), sha: 'dev' });
  });
});
