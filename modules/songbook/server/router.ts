import { ORPCError, api } from '@hct/kernel-sdk';
import type { AuthedContext, Db, ModuleContext } from '@hct/kernel-sdk';
import { and, asc, church, community, desc, eq, ilike, inArray, isNull, or, sql, uuidv7 } from '@hct/kernel-sdk/db';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { SongInput, normTitle } from '../shared/index.ts';
import { setItem, song, songSet } from './schema.ts';

const CROSS = { crossCommunity: true } as const;
/** Update another house church's shared song (RLS: only rows whose `shared` is true). */
const UPDATE_SHARED = { crossCommunity: true, crossCommunityUpdate: true } as const;
/** Church admins only (the kernel refuses anyone else): archive, unshare or import into any house church. */
const AS_CHURCH_ADMIN = { crossCommunity: true, churchAdmin: true } as const;

/* ---------------- helpers ---------------- */

/** Today as YYYY-MM-DD in a time zone. */
export function localDate(tz: string, d: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** Church footer settings and the house church's time zone. The kernel has no service for these yet, so they are read directly. */
async function readChurch(tx: Db, ctx: ModuleContext) {
  const [c] = await tx.select().from(church).limit(1);
  const h = await ctx.community();
  return {
    churchName: c?.name ?? '',
    licenseNo: c?.ccliLicenseNo ?? null,
    usageLine: c?.usageLine ?? 'For use within {church name} only.',
    timezone: h.timezone,
  };
}

const visible = (cid: string) => and(isNull(song.archivedAt), or(eq(song.communityId, cid), eq(song.shared, true)));

const listCols = {
  id: song.id,
  communityId: song.communityId,
  title: song.title,
  artist: song.artist,
  defaultKey: song.defaultKey,
  shared: song.shared,
  ccliSongNo: song.ccliSongNo,
  copiedFromId: song.copiedFromId,
};

const fullCols = {
  ...listCols,
  tempo: song.tempo,
  timeSig: song.timeSig,
  copyright: song.copyright,
  body: song.body,
  createdBy: song.createdBy,
  updatedBy: song.updatedBy,
  updatedAt: song.updatedAt,
  archivedAt: song.archivedAt,
};

/** Search terms -> a `simple` tsquery with prefix matching on every word. */
function tsQuery(q: string): string | null {
  const words = q.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length ? words.map((w) => `${w}:*`).join(' & ') : null;
}

/** Last sung date and last key used by this house church, from its sets. */
async function usage(tx: Db, cid: string, today: string) {
  const rows = await tx
    .select({
      songId: setItem.songId,
      key: setItem.key,
      day: sql<string>`coalesce(${songSet.forDate}, (${songSet.updatedAt} at time zone 'UTC')::date)::text`,
      updatedAt: songSet.updatedAt,
    })
    .from(setItem)
    .innerJoin(songSet, eq(songSet.id, setItem.setId))
    .where(and(eq(songSet.communityId, cid), eq(setItem.communityId, cid)))
    .orderBy(desc(songSet.updatedAt));
  const lastSung = new Map<string, string>();
  const lastKey = new Map<string, string>();
  for (const r of rows) {
    if (r.key && !lastKey.has(r.songId)) lastKey.set(r.songId, r.key);
    if (r.day <= today && (lastSung.get(r.songId) ?? '') < r.day) lastSung.set(r.songId, r.day);
  }
  return { lastSung, lastKey };
}

async function canEditSong(ctx: ModuleContext, s: { communityId: string; createdBy: string | null }) {
  if (await ctx.can('church.admin')) return true;
  if (s.communityId === ctx.communityId)
    return (await ctx.can('songbook.edit')) || (s.createdBy === ctx.user?.personId && (await ctx.can('songbook.add')));
  return ctx.can('songbook.edit'); // a shared song owned by another house church: edit for everyone
}

const songValues = (i: SongInput) => ({
  title: i.title,
  artist: i.artist,
  defaultKey: i.defaultKey,
  tempo: i.tempo ?? null,
  timeSig: i.timeSig,
  ccliSongNo: i.ccliSongNo,
  copyright: i.copyright,
  body: i.body,
});

type SongPatch = Partial<typeof song.$inferInsert>;

/**
 * Change a song. 'edit': anyone who may edit songs (a shared song of another house church is edited for everyone).
 * 'admin-or-owner': the owning house church's editors, or a church admin for another house church's shared song.
 * Cross-house-church writes use the narrow RLS paths: shared rows only, and clearing the flag only as church admin.
 */
async function mutateSong(
  ctx: AuthedContext,
  id: string,
  kind: 'edit' | 'admin-or-owner',
  patchFor: (own: boolean, isAdmin: boolean) => SongPatch,
  expectedUpdatedAt?: Date,
) {
  const cid = ctx.communityId;
  const isAdmin = await ctx.can('church.admin');
  const [s] = await ctx.tx(
    (tx) =>
      tx
        .select({ communityId: song.communityId, createdBy: song.createdBy })
        .from(song)
        .where(and(eq(song.id, id), or(eq(song.communityId, cid), eq(song.shared, true)))),
    CROSS,
  );
  if (!s) throw new ORPCError('NOT_FOUND', { message: 'Song not found' });
  const own = s.communityId === cid;
  const ok = kind === 'edit' || own ? await canEditSong(ctx, s) : isAdmin;
  if (!ok) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
  const patch = { ...patchFor(own, isAdmin), updatedBy: ctx.user.personId, updatedAt: new Date() };
  const where = [eq(song.id, id), own ? eq(song.communityId, cid) : eq(song.shared, true)];
  if (expectedUpdatedAt) where.push(sql`date_trunc('milliseconds', ${song.updatedAt}) = ${expectedUpdatedAt.toISOString()}::timestamptz`);
  const opts = own ? undefined : isAdmin ? AS_CHURCH_ADMIN : UPDATE_SHARED;
  const rows = await ctx.tx(
    (tx) =>
      tx
        .update(song)
        .set(patch)
        .where(and(...where))
        .returning({ id: song.id }),
    opts,
  );
  if (rows.length === 0) {
    throw new ORPCError('CONFLICT', {
      message: expectedUpdatedAt ? 'Someone else changed this song. Reload it and try again.' : 'Song not found',
    });
  }
  return { id };
}

/* ---------------- songs ---------------- */

const Scope = z.enum(['all', 'ours', 'shared']);

const songs = {
  list: api
    .can('songbook.access')
    .input(z.object({ q: z.string().max(200).default(''), scope: Scope.default('all') }).default({ q: '', scope: 'all' }))
    .handler(async ({ context, input }) => {
      const cid = context.communityId;
      const q = input.q.trim();
      return context.tx(async (tx) => {
        const ch = await readChurch(tx, context);
        const filters = [visible(cid)];
        if (input.scope === 'ours') filters.push(eq(song.communityId, cid));
        if (input.scope === 'shared') filters.push(eq(song.shared, true));
        const tq = tsQuery(q);
        if (q) {
          const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
          filters.push(
            or(tq ? sql`${song.search} @@ to_tsquery('simple', ${tq})` : sql`false`, ilike(song.title, like), ilike(song.artist, like))!,
          );
        }
        const rows = await tx
          .select({ ...listCols, rank: tq ? sql<number>`ts_rank(${song.search}, to_tsquery('simple', ${tq}))` : sql<number>`0` })
          .from(song)
          .where(and(...filters))
          .orderBy(...(q ? [desc(sql`rank`)] : []), asc(sql`lower(${song.title})`))
          .limit(500);
        const u = await usage(tx, cid, localDate(ch.timezone, context.now()));
        return rows.map(({ rank: _r, communityId, ...r }) => ({
          ...r,
          mine: communityId === cid,
          lastSung: u.lastSung.get(r.id) ?? null,
          lastKey: u.lastKey.get(r.id) ?? null,
        }));
      }, CROSS);
    }),

  get: api
    .can('songbook.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const cid = context.communityId;
      const res = await context.tx(async (tx) => {
        const [s] = await tx
          .select(fullCols)
          .from(song)
          .where(
            and(
              eq(song.id, input.id),
              or(
                eq(song.communityId, cid),
                eq(song.shared, true),
                sql`exists (select 1 from songbook.set_item i where i.song_id = songbook.song.id and i.community_id = ${cid})`,
              ),
            ),
          );
        if (!s) return null;
        const ch = await readChurch(tx, context);
        const u = await usage(tx, cid, localDate(ch.timezone, context.now()));
        return { s, u };
      }, CROSS);
      if (!res) throw new ORPCError('NOT_FOUND', { message: 'Song not found' });
      const { s, u } = res;
      const people = s.updatedBy ? await context.directory.getPeople([s.updatedBy]).catch(() => []) : [];
      const { communityId, createdBy, updatedBy, ...rest } = s;
      return {
        ...rest,
        mine: communityId === cid,
        canEdit: await canEditSong(context, { communityId, createdBy }),
        isChurchAdmin: await context.can('church.admin'),
        updatedByName: people[0] ? context.directory.displayName(people[0]) : null,
        lastSung: u.lastSung.get(s.id) ?? null,
        lastKey: u.lastKey.get(s.id) ?? null,
      };
    }),

  /** Church footer settings (name, license, usage line). The same on every song and image. */
  footer: api.can('songbook.access').handler(async ({ context }) => {
    const ch = await context.tx((tx) => readChurch(tx, context));
    return { churchName: ch.churchName, licenseNo: ch.licenseNo, usageLine: ch.usageLine };
  }),

  /** Shared songs that match a title or CCLI number, to offer "Use that one" when adding. */
  duplicates: api
    .can('songbook.add')
    .input(z.object({ title: z.string().max(200).default(''), ccliSongNo: z.string().max(20).nullish() }))
    .handler(async ({ context, input }) => {
      const conds: SQL[] = [];
      const t = normTitle(input.title);
      if (t) conds.push(sql`regexp_replace(lower(${song.title}), '[^[:alnum:]]+', ' ', 'g') = ${t}`);
      if (input.ccliSongNo?.trim()) conds.push(eq(song.ccliSongNo, input.ccliSongNo.trim()));
      if (conds.length === 0) return [];
      return context.tx(
        (tx) =>
          tx
            .select({
              id: song.id,
              title: song.title,
              artist: song.artist,
              ccliSongNo: song.ccliSongNo,
              mine: sql<boolean>`${song.communityId} = ${context.communityId}`,
            })
            .from(song)
            .where(and(isNull(song.archivedAt), eq(song.shared, true), or(...conds)))
            .limit(5),
        CROSS,
      );
    }),

  /** Adding needs no cross-house-church access. */
  create: api
    .can('songbook.add')
    .input(SongInput)
    .handler(async ({ context, input }) => {
      const [row] = await context.tx((tx) =>
        tx
          .insert(song)
          .values({
            ...songValues(input),
            shared: input.shared,
            communityId: context.communityId,
            createdBy: context.user.personId,
            updatedBy: context.user.personId,
          })
          .returning({ id: song.id }),
      );
      return { id: row!.id };
    }),

  update: api.authed
    .input(SongInput.extend({ id: z.string(), expectedUpdatedAt: z.date().optional() }))
    .handler(async ({ context, input }) => {
      const { id, expectedUpdatedAt, ...rest } = input;
      return mutateSong(
        context,
        id,
        'edit',
        (own, isAdmin) => ({ ...songValues(rest), ...(own || isAdmin ? { shared: rest.shared } : {}) }),
        expectedUpdatedAt,
      );
    }),

  /** An editable copy for this house church. Keeps a link to the original. */
  copy: api
    .can('songbook.add')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        const [s] = await tx
          .select(fullCols)
          .from(song)
          .where(and(eq(song.id, input.id), visible(context.communityId)));
        if (!s) throw new ORPCError('NOT_FOUND', { message: 'Song not found' });
        const [row] = await tx
          .insert(song)
          .values({
            communityId: context.communityId,
            shared: false,
            title: s.title,
            artist: s.artist,
            defaultKey: s.defaultKey,
            tempo: s.tempo,
            timeSig: s.timeSig,
            ccliSongNo: s.ccliSongNo,
            copyright: s.copyright,
            body: s.body,
            copiedFromId: s.id,
            createdBy: context.user.personId,
            updatedBy: context.user.personId,
          })
          .returning({ id: song.id });
        return { id: row!.id };
      }, CROSS);
    }),

  /** Archive or restore (Undo). A shared song owned by another house church can be archived only by a church admin. */
  archive: api.authed.input(z.object({ id: z.string(), archived: z.boolean() })).handler(async ({ context, input }) => {
    await mutateSong(context, input.id, 'admin-or-owner', () => ({ archivedAt: input.archived ? new Date() : null }));
  }),

  /** Share with all house churches or take back. The owner's editors, or a church admin. */
  setShared: api.authed.input(z.object({ id: z.string(), shared: z.boolean() })).handler(async ({ context, input }) => {
    await mutateSong(context, input.id, 'admin-or-owner', () => ({ shared: input.shared }));
  }),
};

/* ---------------- sets ---------------- */

type SetRow = typeof songSet.$inferSelect;

async function setView(tx: Db, s: SetRow) {
  const items = await tx
    .select({
      id: setItem.id,
      songId: setItem.songId,
      key: setItem.key,
      note: setItem.note,
      position: setItem.position,
      title: song.title,
      artist: song.artist,
      defaultKey: song.defaultKey,
      body: song.body,
      copyright: song.copyright,
      ccliSongNo: song.ccliSongNo,
      shared: song.shared,
      unavailable: sql<boolean>`(${song.archivedAt} is not null or not (${song.communityId} = ${s.communityId} or ${song.shared}))`,
    })
    .from(setItem)
    .innerJoin(song, eq(song.id, setItem.songId))
    .where(and(eq(setItem.setId, s.id), eq(setItem.communityId, s.communityId)))
    .orderBy(asc(setItem.position));
  return {
    id: s.id,
    title: s.title,
    forDate: s.forDate,
    meetingId: s.meetingId,
    pinned: s.pinned,
    updatedAt: s.updatedAt,
    items,
  };
}

async function canEditSet(ctx: ModuleContext, s: Pick<SetRow, 'meetingId'>) {
  if (await ctx.can('songbook.sets')) return true;
  if (s.meetingId && ctx.user) {
    // The person assigned to Worship for the meeting may edit its set (when Scheduling provides it).
    const a = await ctx.capabilities.call('meeting.assignments', { meetingId: s.meetingId });
    return !!a?.some((x) => /worship|music|song/i.test(`${x.scheduleKey} ${x.slot}`) && x.assignee.id === ctx.user?.personId);
  }
  return false;
}

async function loadSet(ctx: ModuleContext, tx: Db, id: string) {
  const [s] = await tx
    .select()
    .from(songSet)
    .where(and(eq(songSet.id, id), eq(songSet.communityId, ctx.communityId)));
  if (!s) throw new ORPCError('NOT_FOUND', { message: 'Set not found' });
  return s;
}

const SetPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  forDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  meetingId: z.string().nullish(),
  pinned: z.boolean().optional(),
});

async function applyMeetingLink(ctx: ModuleContext, tx: Db, meetingId: string | null | undefined, selfId?: string) {
  if (!meetingId) return;
  const m = await ctx.meetings.get(meetingId);
  if (!m) throw new ORPCError('BAD_REQUEST', { message: 'Meeting not found' });
  const [other] = await tx.select({ id: songSet.id, title: songSet.title }).from(songSet).where(eq(songSet.meetingId, meetingId));
  if (other && other.id !== selfId) throw new ORPCError('BAD_REQUEST', { message: `That meeting already has a set: ${other.title}` });
}

const sets = {
  list: api.can('songbook.access').handler(async ({ context }) => {
    return context.tx(async (tx) => {
      const today = localDate((await readChurch(tx, context)).timezone, context.now());
      const rows = await tx
        .select({
          id: songSet.id,
          title: songSet.title,
          forDate: songSet.forDate,
          meetingId: songSet.meetingId,
          pinned: songSet.pinned,
          updatedAt: songSet.updatedAt,
          count: sql<number>`(select count(*)::int from songbook.set_item i where i.set_id = songbook.song_set.id)`,
          titles: sql<
            string[]
          >`coalesce((select array_agg(s.title order by i.position) from songbook.set_item i join songbook.song s on s.id = i.song_id where i.set_id = songbook.song_set.id), '{}')`,
        })
        .from(songSet)
        .where(eq(songSet.communityId, context.communityId))
        .orderBy(desc(songSet.pinned), desc(sql`coalesce(${songSet.forDate}::timestamptz, ${songSet.updatedAt})`));
      return rows.map((r) => ({ ...r, onTop: r.pinned && (!r.forDate || r.forDate >= today) }));
    }, CROSS);
  }),

  /** The set shown at the top of the Songbook (pinned, and not past its date). */
  top: api.can('songbook.access').handler(async ({ context }) => {
    return context.tx(async (tx) => {
      const ch = await readChurch(tx, context);
      const today = localDate(ch.timezone, context.now());
      const [s] = await tx
        .select()
        .from(songSet)
        .where(
          and(
            eq(songSet.communityId, context.communityId),
            eq(songSet.pinned, true),
            or(isNull(songSet.forDate), sql`${songSet.forDate} >= ${today}`),
          ),
        );
      return s ? setView(tx, s) : null;
    }, CROSS);
  }),

  get: api
    .can('songbook.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const res = await context.tx(async (tx) => {
        const s = await loadSet(context, tx, input.id);
        return { s, view: await setView(tx, s) };
      }, CROSS);
      return { ...res.view, canEdit: await canEditSet(context, res.s) };
    }),

  create: api
    .can('songbook.sets')
    .input(
      z.object({
        title: z.string().trim().min(1).max(200),
        forDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullish(),
        meetingId: z.string().nullish(),
      }),
    )
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        await applyMeetingLink(context, tx, input.meetingId);
        let forDate = input.forDate ?? null;
        if (input.meetingId && !forDate) {
          const m = await context.meetings.get(input.meetingId);
          if (m) forDate = localDate((await readChurch(tx, context)).timezone, m.startsAt);
        }
        const [row] = await tx
          .insert(songSet)
          .values({
            communityId: context.communityId,
            title: input.title,
            forDate,
            meetingId: input.meetingId ?? null,
            updatedBy: context.user.personId,
          })
          .returning({ id: songSet.id });
        return { id: row!.id };
      });
    }),

  update: api.authed.input(SetPatch.extend({ id: z.string() })).handler(async ({ context, input }) => {
    return context.tx(async (tx) => {
      const s = await loadSet(context, tx, input.id);
      if (!(await canEditSet(context, s))) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      const patch: Partial<typeof songSet.$inferInsert> = { updatedBy: context.user.personId, updatedAt: new Date() };
      if (input.title !== undefined) patch.title = input.title;
      if (input.forDate !== undefined) patch.forDate = input.forDate ?? null;
      if (input.meetingId !== undefined) {
        await applyMeetingLink(context, tx, input.meetingId, s.id);
        patch.meetingId = input.meetingId ?? null;
        if (input.meetingId && input.forDate === undefined) {
          const m = await context.meetings.get(input.meetingId);
          if (m) patch.forDate = localDate((await readChurch(tx, context)).timezone, m.startsAt);
        }
      }
      if (input.pinned !== undefined) {
        if (!(await context.can('songbook.sets')))
          throw new ORPCError('FORBIDDEN', { message: 'Only worship leaders can choose the songs at the top' });
        // serialize pinning per house church so two leaders cannot both end up pinned
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`songbook.pin:${context.communityId}`}))`);
        if (input.pinned)
          await tx
            .update(songSet)
            .set({ pinned: false })
            .where(and(eq(songSet.communityId, context.communityId), eq(songSet.pinned, true)));
        patch.pinned = input.pinned;
      }
      await tx.update(songSet).set(patch).where(eq(songSet.id, s.id));
      return { id: s.id };
    });
  }),

  /** Replace the whole ordered list (the editor autosaves it after every change). */
  setItems: api.authed
    .input(
      z.object({
        id: z.string(),
        items: z.array(z.object({ songId: z.string(), key: z.string().max(8).nullish(), note: z.string().max(200).nullish() })).max(60),
      }),
    )
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        const s = await loadSet(context, tx, input.id);
        if (!(await canEditSet(context, s))) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
        // only songs newly added need to be available: a song already in the set may have been archived since
        const current = new Set(
          (
            await tx
              .select({ songId: setItem.songId })
              .from(setItem)
              .where(and(eq(setItem.setId, s.id), eq(setItem.communityId, context.communityId)))
          ).map((r) => r.songId),
        );
        const ids = [...new Set(input.items.map((i) => i.songId))].filter((id) => !current.has(id));
        if (ids.length) {
          const found = await tx
            .select({ id: song.id })
            .from(song)
            .where(and(inArray(song.id, ids), visible(context.communityId)));
          if (found.length !== ids.length) throw new ORPCError('BAD_REQUEST', { message: 'A song in this set is no longer available' });
        }
        await tx.delete(setItem).where(eq(setItem.setId, s.id));
        if (input.items.length)
          await tx.insert(setItem).values(
            input.items.map((i, n) => ({
              id: uuidv7(),
              communityId: context.communityId,
              setId: s.id,
              position: n,
              songId: i.songId,
              key: i.key?.trim() || null,
              note: i.note?.trim() || null,
            })),
          );
        await tx.update(songSet).set({ updatedBy: context.user.personId, updatedAt: new Date() }).where(eq(songSet.id, s.id));
        return { count: input.items.length };
      }, CROSS);
    }),

  delete: api.authed.input(z.object({ id: z.string() })).handler(async ({ context, input }) => {
    await context.tx(async (tx) => {
      const s = await loadSet(context, tx, input.id);
      if (!(await canEditSet(context, s))) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      await tx.delete(songSet).where(eq(songSet.id, s.id));
    });
  }),

  /** Upcoming meetings a set can link to. Empty when the house church has no meetings. */
  meetings: api.can('songbook.sets').handler(async ({ context }) => {
    const from = new Date(context.now().getTime() - 24 * 3600 * 1000);
    const list = await context.meetings.list({ from, limit: 12 }).catch(() => []);
    if (list.length === 0) return [];
    const linked = await context.tx((tx) =>
      tx
        .select({ id: songSet.id, meetingId: songSet.meetingId, title: songSet.title })
        .from(songSet)
        .where(
          and(
            eq(songSet.communityId, context.communityId),
            inArray(
              songSet.meetingId,
              list.map((m) => m.id),
            ),
          ),
        ),
    );
    return list.map((m) => ({
      id: m.id,
      title: m.title,
      startsAt: m.startsAt,
      setId: linked.find((l) => l.meetingId === m.id)?.id ?? null,
    }));
  }),
};

/* ---------------- import from the trial ---------------- */

const ImportSongSchema = z.object({
  title: z.string().min(1).max(200),
  artist: z.string().nullable(),
  defaultKey: z.string().max(8).nullable(),
  tempo: z.number().nullable(),
  timeSig: z.string().max(8).nullable(),
  ccliSongNo: z.string().max(20).nullable(),
  copyright: z.string().max(400).nullable(),
  body: z.string().max(60000),
  scope: z.enum(['global', 'church']),
  group: z.string().nullable(),
});

const importRoutes = {
  /** House churches an import can add songs to. */
  targets: api
    .can('church.admin')
    .handler(async ({ context }) =>
      context.tx((tx) =>
        tx
          .select({ id: community.id, name: community.name })
          .from(community)
          .where(isNull(community.archivedAt))
          .orderBy(asc(community.name)),
      ),
    ),

  /**
   * Global trial songs become shared songs (kept by this house church). Songs for one trial house church go to the house
   * church it is mapped to (`mapping`, validated here); songs of unmapped groups are refused and listed.
   */
  run: api
    .can('church.admin')
    .input(
      z.object({
        songs: z.array(ImportSongSchema).max(3000),
        mapping: z.record(z.string(), z.string()).default({}),
        dryRun: z.boolean().default(false),
      }),
    )
    .handler(async ({ context, input }) => {
      return context.tx(async (tx) => {
        const valid = new Set((await tx.select({ id: community.id }).from(community).where(isNull(community.archivedAt))).map((c) => c.id));
        for (const target of Object.values(input.mapping))
          if (!valid.has(target)) throw new ORPCError('BAD_REQUEST', { message: 'Unknown house church in the mapping' });
        const existing = await tx
          .select({ title: song.title, ccli: song.ccliSongNo, owner: song.communityId, shared: song.shared })
          .from(song)
          .where(isNull(song.archivedAt));
        /** Taken titles and CCLI numbers as seen from one house church: its own songs plus every shared song. */
        const seen = new Map<string, { titles: Set<string>; ccli: Set<string> }>();
        const view = (cid: string) => {
          let v = seen.get(cid);
          if (!v) {
            const rows = existing.filter((e) => e.shared || e.owner === cid);
            v = { titles: new Set(rows.map((e) => normTitle(e.title))), ccli: new Set(rows.flatMap((e) => (e.ccli ? [e.ccli] : []))) };
            seen.set(cid, v);
          }
          return v;
        };
        const skipped: { title: string; reason: string }[] = [];
        const toAdd: { s: (typeof input.songs)[number]; owner: string }[] = [];
        for (const s of input.songs) {
          const owner = s.scope === 'global' ? context.communityId : input.mapping[s.group ?? ''];
          if (!owner) {
            skipped.push({ title: s.title, reason: 'No house church chosen for this group' });
            continue;
          }
          const v = view(owner);
          const t = normTitle(s.title);
          if (s.ccliSongNo && v.ccli.has(s.ccliSongNo)) skipped.push({ title: s.title, reason: 'Same CCLI song number' });
          else if (v.titles.has(t)) skipped.push({ title: s.title, reason: 'Same title' });
          else {
            toAdd.push({ s, owner });
            v.titles.add(t);
            if (s.ccliSongNo) v.ccli.add(s.ccliSongNo);
            if (s.scope === 'global')
              for (const o of seen.values()) {
                o.titles.add(t);
                if (s.ccliSongNo) o.ccli.add(s.ccliSongNo);
              }
          }
        }
        if (!input.dryRun)
          for (let i = 0; i < toAdd.length; i += 100)
            await tx.insert(song).values(
              toAdd.slice(i, i + 100).map(({ s, owner }) => ({
                communityId: owner,
                shared: s.scope === 'global',
                title: s.title,
                artist: s.artist,
                defaultKey: s.defaultKey,
                tempo: s.tempo,
                timeSig: s.timeSig,
                ccliSongNo: s.ccliSongNo,
                copyright: s.copyright,
                body: s.body,
                createdBy: context.user.personId,
                updatedBy: context.user.personId,
              })),
            );
        return { added: toAdd.length, shared: toAdd.filter((x) => x.s.scope === 'global').length, skipped, dryRun: input.dryRun };
      }, AS_CHURCH_ADMIN);
    }),
};

export const router = { songs, sets, import: importRoutes };
