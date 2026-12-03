import { type Db, type ModuleContext, ORPCError } from '@hct/kernel-sdk';
import { and, desc, eq, inArray, ne, sql } from '@hct/kernel-sdk/db';
import { type Viewer, dayOf, loadMeeting, nameMap, requireManage } from './access.ts';
import { meeting, pick, topic, topicComment, topicSupport } from './schema.ts';

export type TopicRow = typeof topic.$inferSelect;
const HIDDEN = ['merged', 'withdrawn'] as const;

export interface TopicView {
  id: string;
  meetingId: string;
  kind: 'topic' | 'highlight';
  title: string;
  body: string;
  leadersOnly: boolean;
  status: TopicRow['status'];
  agendaOrder: number | null;
  minutes: number | null;
  authorId: string;
  authorName: string;
  /** Other authors from topics merged into this one */
  mergedAuthors: string[];
  createdAt: Date;
  late: boolean;
  carried: boolean;
  supportCount: number;
  supporters: { id: string; name: string }[];
  iSupport: boolean;
  /** null until the viewer has picked (or is a shepherd) */
  pickCount: number | null;
  myRank: number | null;
  comments: { id: string; authorId: string; authorName: string; body: string; createdAt: Date }[];
}

export async function visibleTopics(ctx: ModuleContext, tx: Db, v: Viewer, meetingId: string, tz: string): Promise<TopicView[]> {
  const [m] = await tx.select().from(meeting).where(eq(meeting.id, meetingId));
  if (!m) return [];
  const rows = await tx
    .select()
    .from(topic)
    .where(and(eq(topic.meetingId, meetingId), v.lead ? undefined : eq(topic.leadersOnly, false)))
    .orderBy(desc(topic.createdAt));
  const live = rows.filter((r) => !(HIDDEN as readonly string[]).includes(r.status));
  const merged = rows.filter((r) => r.status === 'merged');
  const ids = rows.map((r) => r.id);
  const supports = ids.length ? await tx.select().from(topicSupport).where(inArray(topicSupport.topicId, ids)) : [];
  const comments = ids.length
    ? await tx.select().from(topicComment).where(inArray(topicComment.topicId, ids)).orderBy(topicComment.createdAt)
    : [];
  const picks = await tx.select().from(pick).where(eq(pick.meetingId, meetingId));
  const iPicked = picks.some((p) => p.personId === v.personId);
  const names = await nameMap(ctx, [
    ...rows.map((r) => r.authorId),
    ...supports.map((s) => s.personId),
    ...comments.map((c) => c.authorId),
  ]);
  return live.map((r) => {
    const sup = supports.filter((s) => s.topicId === r.id);
    const mergedHere = merged.filter((x) => x.mergedIntoId === r.id);
    return {
      id: r.id,
      meetingId: r.meetingId,
      kind: r.kind,
      title: r.title,
      body: r.body,
      leadersOnly: r.leadersOnly,
      status: r.status,
      agendaOrder: r.agendaOrder,
      minutes: r.minutes,
      authorId: r.authorId,
      authorName: names.get(r.authorId) ?? 'Someone',
      mergedAuthors: mergedHere.map((x) => names.get(x.authorId) ?? 'Someone'),
      createdAt: r.createdAt,
      late: dayOf(r.createdAt, tz) > m.picksDueOn,
      carried: !!r.carriedFromId,
      supportCount: sup.length,
      supporters: sup.map((s) => ({ id: s.personId, name: names.get(s.personId) ?? 'Someone' })),
      iSupport: sup.some((s) => s.personId === v.personId),
      pickCount: iPicked || v.manage ? picks.filter((p) => p.topicId === r.id).length : null,
      myRank: picks.find((p) => p.topicId === r.id && p.personId === v.personId)?.rank ?? null,
      comments: comments
        .filter((c) => c.topicId === r.id)
        .map((c) => ({
          id: c.id,
          authorId: c.authorId,
          authorName: names.get(c.authorId) ?? 'Someone',
          body: c.body,
          createdAt: c.createdAt,
        })),
    };
  });
}

/** Trigram similarity in plain TypeScript (fallback when pg_trgm cannot be enabled). */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const out = new Set<string>();
    for (const w of s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)) {
      const p = `  ${w} `;
      for (let i = 0; i < p.length - 2; i++) out.add(p.slice(i, i + 3));
    }
    return out;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (!ga.size || !gb.size) return 0;
  let both = 0;
  for (const g of ga) if (gb.has(g)) both++;
  return both / (ga.size + gb.size - both);
}

let trgmReady: boolean | null = null;

/** Similar inbox topics (title) for "Me too instead". Uses pg_trgm; falls back to a TypeScript trigram match. */
export async function similarTopics(ctx: ModuleContext, v: Viewer, meetingId: string, title: string, threshold = 0.3) {
  if (title.trim().length < 3) return [];
  if (trgmReady === null) {
    // pg_trgm is created by a migration (never at runtime); without it the TypeScript trigram match is used.
    try {
      await ctx.tx((tx) => tx.execute(sql`select similarity('a', 'a')`));
      trgmReady = true;
    } catch {
      trgmReady = false;
    }
  }
  const visible = and(
    eq(topic.meetingId, meetingId),
    ne(topic.status, 'merged'),
    ne(topic.status, 'withdrawn'),
    v.lead ? undefined : eq(topic.leadersOnly, false),
  );
  if (trgmReady) {
    try {
      const rows = await ctx.tx((tx) =>
        tx
          .select({ id: topic.id, title: topic.title, score: sql<number>`similarity(${topic.title}, ${title})` })
          .from(topic)
          .where(and(visible, sql`similarity(${topic.title}, ${title}) > ${threshold}`))
          .orderBy(sql`similarity(${topic.title}, ${title}) desc`)
          .limit(3),
      );
      return rows.map((r) => ({ id: r.id, title: r.title }));
    } catch {
      trgmReady = false;
    }
  }
  const rows = await ctx.tx((tx) => tx.select({ id: topic.id, title: topic.title }).from(topic).where(visible));
  return rows
    .map((r) => ({ ...r, score: trigramSimilarity(r.title, title) }))
    .filter((r) => r.score > threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ id, title: t }) => ({ id, title: t }));
}

/** Load a topic the viewer may see, within a meeting they may see. */
export async function loadTopic(ctx: ModuleContext, tx: Db, v: Viewer, topicId: string) {
  const [t] = await tx.select().from(topic).where(eq(topic.id, topicId));
  if (!t || (t.leadersOnly && !v.lead)) throw new ORPCError('NOT_FOUND', { message: 'Topic not found' });
  const m = await loadMeeting(ctx, tx, v, t.meetingId);
  return { t, m };
}

/** Merge `from` into `into`: keeps both authors, all Me toos, comments and picks. */
export async function mergeTopics(ctx: ModuleContext, tx: Db, v: Viewer, fromId: string, intoId: string) {
  requireManage(v);
  if (fromId === intoId) throw new ORPCError('BAD_REQUEST', { message: 'Pick two different topics' });
  const [from] = await tx.select().from(topic).where(eq(topic.id, fromId));
  const [into] = await tx.select().from(topic).where(eq(topic.id, intoId));
  if (from && into && from.leadersOnly !== into.leadersOnly)
    throw new ORPCError('BAD_REQUEST', { message: 'Leaders-only and open topics cannot be merged' });
  if (!from || !into || from.meetingId !== into.meetingId)
    throw new ORPCError('BAD_REQUEST', { message: 'Topics must be in the same meeting' });
  const base = { communityId: ctx.communityId };
  const sups = await tx.select().from(topicSupport).where(eq(topicSupport.topicId, fromId));
  const people = new Set([...sups.map((s) => s.personId), from.authorId]);
  people.delete(into.authorId);
  if (people.size)
    await tx
      .insert(topicSupport)
      .values([...people].map((personId) => ({ ...base, topicId: intoId, personId })))
      .onConflictDoNothing();
  await tx.delete(topicSupport).where(eq(topicSupport.topicId, fromId));
  await tx.update(topicComment).set({ topicId: intoId }).where(eq(topicComment.topicId, fromId));
  const fromPicks = await tx.select().from(pick).where(eq(pick.topicId, fromId));
  const intoPicks = await tx.select().from(pick).where(eq(pick.topicId, intoId));
  for (const p of fromPicks) {
    if (intoPicks.some((x) => x.personId === p.personId)) await tx.delete(pick).where(eq(pick.id, p.id));
    else await tx.update(pick).set({ topicId: intoId }).where(eq(pick.id, p.id));
  }
  await tx.update(topic).set({ status: 'merged', mergedIntoId: intoId, agendaOrder: null }).where(eq(topic.id, fromId));
}
