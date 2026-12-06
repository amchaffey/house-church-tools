import { randomBytes } from 'node:crypto';
import { HUES } from '@hct/contracts';
import type { Db } from '@hct/kernel-sdk';
import { and, community, desc, eq, feedbackReport, gt, isNotNull, lt, person, sql } from '@hct/kernel-sdk/db';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { churchTimezone } from './church.ts';
import type { Env } from './config.ts';
import type { GithubClient } from './github.ts';

/** Limits, all counted in Postgres (an in-memory counter resets whenever the machine sleeps). */
export const FEEDBACK_LIMITS = {
  perPersonPerDay: 10,
  issuesPerDay: 50,
  maxAttempts: 5,
  screenshotMaxBytes: 1.5 * 1024 * 1024,
  screenshotKeepDays: 90,
};
export const TOO_MANY_REPORTS = "You've sent a lot today. Try again tomorrow, or tell your house church leader.";

const text = (max: number) => z.string().trim().max(max);

/** What the browser tells us about the screen. The server treats all of it as untrusted text. */
export const FeedbackContextInput = z.object({
  path: text(300),
  route: text(300),
  moduleId: text(60).optional(),
  toolName: text(40).optional(),
  toolHue: z.enum(HUES).optional(),
  viewport: z.object({ w: z.number().int().min(0).max(20000), h: z.number().int().min(0).max(20000) }),
  theme: z.enum(['light', 'dark']),
  reducedMotion: z.boolean(),
  pwa: z.boolean(),
  userAgent: text(400),
  errors: z
    .array(z.object({ message: text(300), procedure: text(100).optional(), status: z.number().int().optional(), at: text(40).optional() }))
    .max(5),
});
export type FeedbackContextInput = z.infer<typeof FeedbackContextInput>;

export const FeedbackSubmitInput = z.object({
  kind: z.enum(['bug', 'idea', 'question']),
  body: z.string().trim().min(10, 'Tell us a little more (at least 10 characters).').max(5000, 'Please keep it under 5,000 characters.'),
  /** A JPEG, base64 encoded, up to 1.5 MB once decoded. */
  image: z.string().max(2_200_000).optional(),
  context: FeedbackContextInput,
});
export type FeedbackSubmitInput = z.infer<typeof FeedbackSubmitInput>;

export type FeedbackRole = 'member' | 'admin' | 'developer';

/** Stored with the report. Browser fields come from the client; the rest the server filled in itself. */
export interface ReportContext extends FeedbackContextInput {
  from: string;
  role: FeedbackRole;
  church: string;
  timezone: string;
  tool: { id: string | null; name: string; mode: string | null };
}

/* ---------- the issue ---------- */

const ZWSP = '​';
/** A zero-width space after @ and # so a report cannot ping people or link issues and pull requests. */
export const neutralize = (s: string) => s.replace(/[@#]/g, (c) => c + ZWSP);
const cell = (s: string) => neutralize(s.replace(/\s+/g, ' ').trim()).replace(/\|/g, '\\|');
const code = (s: string) => `\`${neutralize(s.replace(/[`\r\n]+/g, ' ').trim())}\``;

export const firstNameLastInitial = (p: { firstName: string; lastName: string }) =>
  `${p.firstName.trim()}${p.lastName.trim() ? ` ${p.lastName.trim()[0]!.toUpperCase()}.` : ''}`;

export function issueTitle(toolName: string, body: string): string {
  const first = (body.split(/\r?\n/).find((l) => l.trim()) ?? '').trim().replace(/\s+/g, ' ');
  const line = first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first;
  return `[${toolName.replace(/[[\]\r\n]+/g, ' ').trim() || 'App'}] ${neutralize(line)}`;
}

/** "Safari 18 on iPhone" from a user agent string. Good enough to triage; not a full parser. */
export function describeBrowser(ua: string): string {
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /CrOS/.test(ua)
              ? 'ChromeOS'
              : /Linux/.test(ua)
                ? 'Linux'
                : null;
  const pick = (re: RegExp, name: string) => {
    const m = re.exec(ua);
    return m ? `${name} ${m[1]!.split('.')[0]}` : null;
  };
  const browser =
    pick(/(?:Edg|EdgA|EdgiOS)\/([\d.]+)/, 'Edge') ??
    pick(/(?:FxiOS|Firefox)\/([\d.]+)/, 'Firefox') ??
    pick(/(?:CriOS|Chrome)\/([\d.]+)/, 'Chrome') ??
    pick(/Version\/([\d.]+).*Safari/, 'Safari') ??
    (ua ? 'Unknown browser' : 'Unknown browser');
  return os ? `${browser} on ${os}` : browser;
}

export function formatChurchTime(at: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    })
      .format(at)
      .replace(/^(\w+),/, '$1');
  } catch {
    return at.toISOString();
  }
}

export interface IssueReport {
  id: number;
  kind: 'bug' | 'idea' | 'question';
  body: string;
  createdAt: Date;
  screenshotKey: string | null;
  context: ReportContext;
}

/** Title, Markdown body and labels for one report. Never includes an email address. */
export function buildIssue(r: IssueReport, o: { appUrl: string; version: string }) {
  const c = r.context;
  const quote = r.body
    .trim()
    .split(/\r?\n/)
    .map((l) => (l.trim() ? `> ${neutralize(l)}` : '>'))
    .join('\n');
  const mode = c.tool.mode ? `, ${c.tool.mode[0]!.toUpperCase()}${c.tool.mode.slice(1)}` : '';
  const lines = [
    quote,
    ...(r.screenshotKey ? ['', `![screenshot](${o.appUrl.replace(/\/$/, '')}/f/${r.screenshotKey}.jpg)`] : []),
    '',
    '| | |',
    '|---|---|',
    `| From | ${cell(`${c.from} (${c.role}, ${c.church})`)} · report #${r.id} in the app |`,
    `| Page | ${code(c.route || c.path)} (${cell(c.tool.name)}${mode}) |`,
    `| Version | ${cell(o.version)} |`,
    `| Browser | ${cell(`${describeBrowser(c.userAgent)} · ${c.viewport.w}×${c.viewport.h} · ${c.theme}${c.pwa ? ' · installed app' : ''}${c.reducedMotion ? ' · reduced motion' : ''}`)} |`,
    `| When | ${cell(formatChurchTime(r.createdAt, c.timezone))} |`,
  ];
  if (c.errors.length) {
    lines.push(
      '',
      `<details><summary>Recent errors (${c.errors.length})</summary>`,
      '',
      '```',
      ...c.errors.map((e) =>
        neutralize(
          [e.procedure, e.status ? String(e.status) : null, e.message].filter(Boolean).join(' · ').replace(/`/g, "'").replace(/\s+/g, ' '),
        ),
      ),
      '```',
      '',
      '</details>',
    );
  }
  return {
    title: issueTitle(c.tool.name, r.body),
    body: lines.join('\n'),
    labels: ['feedback', r.kind, `tool:${c.tool.id ?? 'shell'}`],
  };
}

/** The tool hues as hex (the light-mode values from the design tokens), for GitHub label colors. */
const HUE_HEX: Record<string, string> = {
  slate: '2f5e9e',
  teal: '137a7a',
  indigo: '3b3fa0',
  plum: '7a3a8c',
  gold: 'b57a0e',
  brick: 'a8462a',
  olive: '4f7a1e',
  violet: '6b3fa6',
  rose: 'b8396e',
  tomato: 'b32a2a',
  blue: '1f5fbf',
  stone: '6b6258',
  pine: '1e6b4a',
  cyan: '0b7a9e',
};
const BASE_LABELS = [
  { name: 'feedback', color: '6b6258', description: 'Sent from inside the app' },
  { name: 'bug', color: 'b32a2a', description: 'Something is broken' },
  { name: 'idea', color: '1f5fbf', description: 'A suggestion' },
  { name: 'question', color: '7a3a8c', description: 'Someone asked a question' },
  { name: 'tool:shell', color: '6b6258', description: 'Not inside a tool (dashboard, account, house church page)' },
];

/* ---------- the service ---------- */

const DAY = 24 * 3600 * 1000;
const titleCase = (id: string) => id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());

export interface FeedbackDeps {
  db: Db;
  env: Env;
  github: GithubClient;
  /** Module ids that exist, and each one's release mode (for the issue's Page row). */
  moduleIds: () => string[];
  releaseModes: () => Promise<Map<string, string>>;
  version: () => string;
  now?: () => Date;
}

export interface FeedbackUser {
  personId: string;
  communityId: string | null;
  isDeveloper: boolean;
}

export type Feedback = ReturnType<typeof createFeedback>;

export function createFeedback(deps: FeedbackDeps) {
  const { db, github } = deps;
  const now = () => (deps.now ?? (() => new Date()))();
  const labelsKnown = new Set<string>();

  const countSince = async (since: Date, o: { personId?: string; sent?: boolean }) => {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(feedbackReport)
      .where(
        and(
          o.sent ? and(eq(feedbackReport.status, 'sent'), gt(feedbackReport.sentAt, since)) : gt(feedbackReport.createdAt, since),
          o.personId ? eq(feedbackReport.personId, o.personId) : undefined,
        ),
      );
    return r?.n ?? 0;
  };
  const issueRoom = async (at = now()) => (await countSince(new Date(at.getTime() - DAY), { sent: true })) < FEEDBACK_LIMITS.issuesPerDay;

  const labelsFor = (ctx: ReportContext, hue?: string) => {
    const out = BASE_LABELS.filter((l) => !labelsKnown.has(l.name));
    const tool = `tool:${ctx.tool.id ?? 'shell'}`;
    if (ctx.tool.id && !BASE_LABELS.some((l) => l.name === tool))
      out.push({ name: tool, color: HUE_HEX[hue ?? 'stone'] ?? HUE_HEX.stone!, description: `Reported inside ${ctx.tool.name}` });
    return out;
  };

  /**
   * One try at filing the issue. It first claims the try (attempts + 1 where the count is unchanged) so the inline send and the
   * hourly sweep can never both send the same report. Returns the row's new status.
   */
  async function attempt(id: number, o: { signal?: AbortSignal } = {}): Promise<'sent' | 'saved' | 'failed' | 'skipped'> {
    if (!github.configured) return 'skipped';
    const [row] = await db.select().from(feedbackReport).where(eq(feedbackReport.id, id));
    if (!row || row.status !== 'saved') return 'skipped';
    const [claimed] = await db
      .update(feedbackReport)
      .set({ attempts: row.attempts + 1 })
      .where(and(eq(feedbackReport.id, id), eq(feedbackReport.status, 'saved'), eq(feedbackReport.attempts, row.attempts)))
      .returning({ attempts: feedbackReport.attempts });
    if (!claimed) return 'skipped';
    const signal = o.signal ?? AbortSignal.timeout(5000);
    try {
      const ctx = row.context as unknown as ReportContext;
      const issue = buildIssue(
        {
          id: row.id,
          kind: row.kind,
          body: row.body,
          createdAt: row.createdAt,
          screenshotKey: row.screenshot ? row.screenshotKey : null,
          context: ctx,
        },
        { appUrl: deps.env.APP_URL, version: deps.version() },
      );
      const hue = (row.context as { toolHue?: string }).toolHue;
      const fresh = labelsFor(ctx, hue);
      if (fresh.length) {
        await github.ensureLabels(fresh, { signal });
        for (const l of fresh) labelsKnown.add(l.name);
      }
      const created = await github.createIssue(issue, { signal });
      await db
        .update(feedbackReport)
        .set({ status: 'sent', issueNumber: created.number, sentAt: now(), error: null })
        .where(eq(feedbackReport.id, id));
      return 'sent';
    } catch (e) {
      const dead = claimed.attempts >= FEEDBACK_LIMITS.maxAttempts;
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await db
        .update(feedbackReport)
        .set({ status: dead ? 'failed' : 'saved', error: message })
        .where(eq(feedbackReport.id, id));
      return dead ? 'failed' : 'saved';
    }
  }

  return {
    github,

    /** Save a report from a signed-in member, then try GitHub right away (5 seconds at most). The hourly sweep retries a failed try. */
    async submit(user: FeedbackUser, role: FeedbackRole, input: FeedbackSubmitInput) {
      if (!user.communityId) throw new ORPCError('FORBIDDEN', { message: 'Reports can be sent from inside a house church.' });
      let image: Buffer | null = null;
      if (input.image) {
        image = Buffer.from(input.image.replace(/^data:image\/jpeg;base64,/, ''), 'base64');
        if (image.length === 0 || image.length > FEEDBACK_LIMITS.screenshotMaxBytes)
          throw new ORPCError('BAD_REQUEST', { message: 'That picture is too large. Try one under 1.5 MB.' });
        if (!(image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff))
          throw new ORPCError('BAD_REQUEST', { message: 'That picture is not a JPEG.' });
      }
      if (
        !user.isDeveloper &&
        (await countSince(new Date(now().getTime() - DAY), { personId: user.personId })) >= FEEDBACK_LIMITS.perPersonPerDay
      )
        throw new ORPCError('TOO_MANY_REQUESTS', { message: TOO_MANY_REPORTS });

      const [who] = await db
        .select({ firstName: person.firstName, lastName: person.lastName, church: community.name })
        .from(person)
        .innerJoin(community, eq(community.id, person.communityId))
        .where(eq(person.id, user.personId));
      if (!who) throw new ORPCError('FORBIDDEN', { message: 'Reports can be sent from inside a house church.' });
      const timezone = await churchTimezone(db);

      const c = input.context;
      const known = c.moduleId && deps.moduleIds().includes(c.moduleId) ? c.moduleId : null;
      const modes = known ? await deps.releaseModes() : new Map<string, string>();
      const context: ReportContext = {
        ...c,
        from: firstNameLastInitial(who),
        role,
        church: who.church,
        timezone,
        tool: { id: known, name: c.toolName || (known ? titleCase(known) : 'App'), mode: known ? (modes.get(known) ?? 'develop') : null },
      };
      const [row] = await db
        .insert(feedbackReport)
        .values({
          communityId: user.communityId,
          personId: user.personId,
          kind: input.kind,
          body: input.body,
          context: context as unknown as Record<string, unknown>,
          screenshot: image,
          screenshotKey: image ? randomBytes(16).toString('base64url') : null,
          createdAt: now(),
        })
        .returning({ id: feedbackReport.id });
      const id = row!.id;
      if (github.configured && (await issueRoom())) await attempt(id).catch((e) => console.error('[feedback] send', e));
      const [after] = await db.select({ status: feedbackReport.status }).from(feedbackReport).where(eq(feedbackReport.id, id));
      return { id, status: after?.status ?? 'saved', githubConfigured: github.configured };
    },

    /** The sweep: file reports that are still waiting (oldest first, within the daily cap), then delete old screenshots. */
    async sweep(at = now()) {
      const cutoff = new Date(at.getTime() - FEEDBACK_LIMITS.screenshotKeepDays * DAY);
      await db
        .update(feedbackReport)
        .set({ screenshot: null, screenshotKey: null })
        .where(and(lt(feedbackReport.createdAt, cutoff), isNotNull(feedbackReport.screenshot)));
      if (!github.configured) return;
      const waiting = await db
        .select({ id: feedbackReport.id })
        .from(feedbackReport)
        // not in the last two minutes: that report may still be on its first, inline try
        .where(
          and(
            eq(feedbackReport.status, 'saved'),
            lt(feedbackReport.attempts, FEEDBACK_LIMITS.maxAttempts),
            lt(feedbackReport.createdAt, new Date(at.getTime() - 2 * 60 * 1000)),
          ),
        )
        .orderBy(feedbackReport.id)
        .limit(25);
      for (const r of waiting) {
        if (!(await issueRoom(at))) break;
        await attempt(r.id, { signal: AbortSignal.timeout(15_000) }).catch((e) => console.error('[feedback sweep]', e));
      }
    },

    /** Developer: reset a saved or failed report and try again now. */
    async retry(id: number) {
      const [row] = await db
        .update(feedbackReport)
        .set({ status: 'saved', attempts: 0, error: null })
        .where(and(eq(feedbackReport.id, id), sql`${feedbackReport.status} in ('saved', 'failed')`))
        .returning({ id: feedbackReport.id });
      if (!row) throw new ORPCError('NOT_FOUND', { message: 'That report was already sent.' });
      await attempt(id);
      const [after] = await db
        .select({ status: feedbackReport.status, error: feedbackReport.error })
        .from(feedbackReport)
        .where(eq(feedbackReport.id, id));
      return { status: after?.status ?? 'saved', error: after?.error ?? null };
    },

    /** Developer page: newest first, with the reporter's name and email (the only place the email is shown). */
    async list(limit = 100) {
      const rows = await db
        .select({
          id: feedbackReport.id,
          kind: feedbackReport.kind,
          body: feedbackReport.body,
          context: feedbackReport.context,
          status: feedbackReport.status,
          attempts: feedbackReport.attempts,
          issueNumber: feedbackReport.issueNumber,
          error: feedbackReport.error,
          createdAt: feedbackReport.createdAt,
          hasScreenshot: sql<boolean>`${feedbackReport.screenshot} is not null`,
          firstName: person.firstName,
          lastName: person.lastName,
          email: person.email,
        })
        .from(feedbackReport)
        .innerJoin(person, eq(person.id, feedbackReport.personId))
        .orderBy(desc(feedbackReport.id))
        .limit(limit);
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        tool: (r.context as { tool?: { name?: string } }).tool?.name ?? 'App',
        firstLine: (r.body.split(/\r?\n/).find((l) => l.trim()) ?? '').trim().slice(0, 140),
        reporterName: `${r.firstName} ${r.lastName}`.trim(),
        reporterEmail: r.email,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: FEEDBACK_LIMITS.maxAttempts,
        issueNumber: r.issueNumber,
        issueUrl: r.issueNumber && github.repo ? `https://github.com/${github.repo}/issues/${r.issueNumber}` : null,
        error: r.error,
        hasScreenshot: r.hasScreenshot,
        createdAt: r.createdAt,
      }));
    },

    status: () => ({ configured: github.configured, repo: github.repo }),

    /** The JPEG behind /f/<key>.jpg, or null. */
    async screenshot(key: string): Promise<Buffer | null> {
      if (!/^[A-Za-z0-9_-]{22}$/.test(key)) return null;
      const [r] = await db.select({ s: feedbackReport.screenshot }).from(feedbackReport).where(eq(feedbackReport.screenshotKey, key));
      return r?.s ?? null;
    },
  };
}
