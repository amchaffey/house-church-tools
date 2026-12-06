import { randomBytes } from 'node:crypto';
import { HUES } from '@hct/contracts';
import type { Db } from '@hct/kernel-sdk';
import { and, community, desc, eq, feedbackReport, gt, isNotNull, lt, person, sql } from '@hct/kernel-sdk/db';
import type { ReleaseMode } from '@hct/kernel-sdk';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { churchTimezone } from './church.ts';
import type { Env } from './config.ts';
import type { GithubClient } from './github.ts';
import { effectiveMode } from './release.ts';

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
/** Breaks github.com issue and pull request URLs so GitHub does not turn them into cross-references. */
const breakIssueUrls = (s: string) => s.replace(/(github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/)(?=\d)/gi, (m) => m + ZWSP);
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;
/**
 * One line of report text, made safe to show as plain text inside a Markdown quote: HTML and Markdown punctuation are escaped,
 * a leading list or heading marker is escaped, issue URLs are broken, and @ and # are neutralized.
 */
export function plainLine(line: string): string {
  const escaped = breakIssueUrls(line)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]()!|~]/g, '\\$&')
    .replace(/^(\s*)([#>+\-=])/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])/, '$1\\$2');
  return neutralize(escaped);
}
const cell = (s: string) => neutralize(s.replace(/\s+/g, ' ').trim()).replace(/\|/g, '\\|');
const code = (s: string) => `\`${neutralize(s.replace(/[`\r\n]+/g, ' ').trim()).replace(/\|/g, '\\|')}\``;

export const firstNameLastInitial = (p: { firstName: string; lastName: string }) =>
  `${p.firstName.trim()}${p.lastName.trim() ? ` ${p.lastName.trim()[0]!.toUpperCase()}.` : ''}`;

export function issueTitle(toolName: string, body: string): string {
  const first = (body.split(LINE_BREAK).find((l) => l.trim()) ?? '').trim().replace(/\s+/g, ' ');
  const line = first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first;
  return `[${toolName.replace(/[[\]\r\n]+/g, ' ').trim() || 'App'}] ${neutralize(breakIssueUrls(line))}`;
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

/** Hidden in the issue body so a report that was filed but not recorded can be found again instead of filed twice. */
export const reportMarker = (id: number) => `<!-- hct-report-${id} -->`;

/** Title, Markdown body and labels for one report. Never includes an email address. */
export function buildIssue(r: IssueReport, o: { appUrl: string; version: string }) {
  const c = r.context;
  const quote = r.body
    .trim()
    .split(LINE_BREAK)
    .map((l) => (l.trim() ? `> ${plainLine(l)}` : '>'))
    .join('\n');
  const mode = c.tool.mode ? `, ${c.tool.mode[0]!.toUpperCase()}${c.tool.mode.slice(1)}` : '';
  const lines = [
    quote,
    ...(r.screenshotKey ? ['', `![screenshot](${o.appUrl.replace(/\/$/, '')}/f/${r.screenshotKey}.jpg)`] : []),
    '',
    '| | |',
    '|---|---|',
    `| From | ${cell(`${c.from} (${c.role}, ${c.church})`)} · report ${r.id} in the app |`,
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
  lines.push('', reportMarker(r.id));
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
/** A send that started this recently is treated as still running (every send gives up within 15 seconds). */
const IN_FLIGHT_MS = 30_000;
type Outcome = 'sent' | 'saved' | 'failed' | 'skipped' | 'capped' | 'offline';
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

  const labelsFor = (ctx: ReportContext, hue?: string) => {
    const out = BASE_LABELS.filter((l) => !labelsKnown.has(l.name));
    const tool = `tool:${ctx.tool.id ?? 'shell'}`;
    if (ctx.tool.id && !BASE_LABELS.some((l) => l.name === tool))
      out.push({ name: tool, color: HUE_HEX[hue ?? 'stone'] ?? HUE_HEX.stone!, description: `Reported inside ${ctx.tool.name}` });
    return out;
  };

  const isNetworkError = (e: unknown) =>
    e instanceof TypeError || (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError'));

  /**
   * One try at filing the issue. It first claims the try (attempts + 1 where the count is unchanged) so the inline send and the
   * hourly sweep can never both send the same report. The claim happens under a global lock together with the daily cap check,
   * which counts issues already sent plus sends in flight, so concurrent sends cannot overshoot the cap.
   * 'capped' means the daily cap is used up; 'offline' means GitHub could not be reached (the report stays saved).
   */
  async function attempt(id: number, o: { signal?: AbortSignal; at?: Date } = {}): Promise<Outcome> {
    if (!github.configured) return 'skipped';
    const at = o.at ?? now();
    const claim = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('feedback-global'))`);
      const [row] = await tx.select().from(feedbackReport).where(eq(feedbackReport.id, id));
      if (!row || row.status !== 'saved') return 'skipped' as const;
      // One statement, so a send that finishes in between is counted once (as sent or as in flight), never missed.
      const [used] = await tx
        .select({
          n: sql<number>`count(*) filter (where (${feedbackReport.status} = 'sent' and ${feedbackReport.sentAt} > ${new Date(at.getTime() - DAY)})
            or (${feedbackReport.status} = 'saved' and ${feedbackReport.attemptingAt} > ${new Date(at.getTime() - IN_FLIGHT_MS)}))::int`,
        })
        .from(feedbackReport);
      if ((used?.n ?? 0) >= FEEDBACK_LIMITS.issuesPerDay) return 'capped' as const;
      const [claimed] = await tx
        .update(feedbackReport)
        .set({ attempts: row.attempts + 1, attemptingAt: at })
        .where(and(eq(feedbackReport.id, id), eq(feedbackReport.status, 'saved'), eq(feedbackReport.attempts, row.attempts)))
        .returning({ attempts: feedbackReport.attempts });
      return claimed ? { row, attempts: claimed.attempts } : ('skipped' as const);
    });
    if (typeof claim === 'string') return claim;
    const { row } = claim;
    const signal = o.signal ?? AbortSignal.timeout(5000);
    try {
      // An earlier try may have reached GitHub and only timed out on the way back: look for its issue before filing another.
      if (row.attempts > 0 || row.error) {
        const found = await github.findIssueByMarker(reportMarker(id), new Date(row.createdAt.getTime() - 60_000), { signal });
        if (found) {
          await db
            .update(feedbackReport)
            .set({ status: 'sent', issueNumber: found, sentAt: now(), error: null, attemptingAt: null })
            .where(eq(feedbackReport.id, id));
          return 'sent';
        }
      }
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
      if (fresh.length) for (const name of await github.ensureLabels(fresh, { signal })) labelsKnown.add(name);
      const created = await github.createIssue(issue, { signal });
      await db
        .update(feedbackReport)
        .set({ status: 'sent', issueNumber: created.number, sentAt: now(), error: null, attemptingAt: null })
        .where(eq(feedbackReport.id, id));
      return 'sent';
    } catch (e) {
      const dead = claim.attempts >= FEEDBACK_LIMITS.maxAttempts;
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await db
        .update(feedbackReport)
        .set({ status: dead ? 'failed' : 'saved', error: message, attemptingAt: null })
        .where(eq(feedbackReport.id, id));
      return dead ? 'failed' : isNetworkError(e) ? 'offline' : 'saved';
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
      // The browser's tool name is only trusted for screens outside any tool (and then only as plain words).
      const toolName = known
        ? titleCase(known)
        : (c.toolName ?? '')
            .replace(/[^\p{L}\p{N} '&-]+/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim() || 'App';
      const context: ReportContext = {
        ...c,
        from: firstNameLastInitial(who),
        role,
        church: who.church,
        timezone,
        tool: { id: known, name: toolName, mode: known ? effectiveMode(known, modes.get(known) as ReleaseMode | undefined) : null },
      };
      const communityId = user.communityId;
      // One person's reports are counted and saved under their own lock, so two at once cannot both pass the limit.
      const id = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${user.personId}))`);
        if (!user.isDeveloper) {
          const [r] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(feedbackReport)
            .where(and(gt(feedbackReport.createdAt, new Date(now().getTime() - DAY)), eq(feedbackReport.personId, user.personId)));
          if ((r?.n ?? 0) >= FEEDBACK_LIMITS.perPersonPerDay) throw new ORPCError('TOO_MANY_REQUESTS', { message: TOO_MANY_REPORTS });
        }
        const [row] = await tx
          .insert(feedbackReport)
          .values({
            communityId,
            personId: user.personId,
            kind: input.kind,
            body: input.body,
            context: context as unknown as Record<string, unknown>,
            screenshot: image,
            screenshotKey: image ? randomBytes(16).toString('base64url') : null,
            createdAt: now(),
          })
          .returning({ id: feedbackReport.id });
        return row!.id;
      });
      if (github.configured) await attempt(id).catch((e) => console.error('[feedback] send', e));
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
        const outcome = await attempt(r.id, { signal: AbortSignal.timeout(15_000), at }).catch((e) => {
          console.error('[feedback sweep]', e);
          return 'offline' as const;
        });
        // Daily cap used up, or GitHub unreachable: the rest would only wait their turn too. Try again next hour.
        if (outcome === 'capped' || outcome === 'offline') break;
      }
    },

    /** Developer: reset a saved or failed report and try again now. */
    async retry(id: number) {
      const [row] = await db
        .update(feedbackReport)
        .set({ status: 'saved', attempts: 0 })
        .where(
          and(
            eq(feedbackReport.id, id),
            sql`${feedbackReport.status} in ('saved', 'failed')`,
            // a send that is running right now would be doubled
            sql`(${feedbackReport.attemptingAt} is null or ${feedbackReport.attemptingAt} < ${new Date(now().getTime() - IN_FLIGHT_MS)})`,
          ),
        )
        .returning({ id: feedbackReport.id });
      if (!row) {
        const [cur] = await db.select({ status: feedbackReport.status }).from(feedbackReport).where(eq(feedbackReport.id, id));
        if (cur && cur.status !== 'sent')
          throw new ORPCError('CONFLICT', { message: 'That report is being sent right now. Try again in a minute.' });
        throw new ORPCError('NOT_FOUND', { message: 'That report was already sent.' });
      }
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
