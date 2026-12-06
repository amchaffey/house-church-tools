import { ORPCError, PageInput, api } from '@hct/kernel-sdk';
import type { AuthedContext, Db, ModuleContext } from '@hct/kernel-sdk';
import { and, asc, church, desc, eq, ilike, inArray, isNull, meeting, or, sql, uuidv7 } from '@hct/kernel-sdk/db';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { SongInput, meetingLabel, normTitle, setName } from '../shared/index.ts';
import { syncSetPage } from './publish.ts';
import { setItem, song, songSet } from './schema.ts';

const CROSS = { crossCommunity: true } as const;
/** Update another house church's shared song (RLS: only rows whose `shared` is true). */
const UPDATE_SHARED = { crossCommunity: true, crossCommunityUpdate: true } as const;
/** Church admins only (the kernel refuses anyone else): archive or unshare in any house church. */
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
  if (!ok) throw new ORPCError('FORBIDDEN', { message: "You don't have permission to do that" });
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
      message: expectedUpdatedAt ? 'Someone else changed this song while you were editing. Reload it and try again.' : 'Song not found',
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
          // Unfiltered, this is the whole list the browser searches (titles and artists), so allow plenty.
          .limit(q ? 500 : 5000);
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

/**
 * Public domain songs may be shown to anyone: the copyright line reads "Public domain" (a qualifier may follow, as in "Public domain,
 * arr. 2001"). It must start with it: "Not public domain" or "Adapted from a public domain text © 2012" stay members only.
 */
export const isPublicDomain = (copyright: string | null | undefined) => /^\s*public domain\b/i.test(copyright ?? '');

type SetRow = typeof songSet.$inferSelect;

/** The meeting a set is named after, if it has one. */
async function setMeeting(tx: Db, s: Pick<SetRow, 'meetingId'>) {
  if (!s.meetingId) return null;
  const [m] = await tx.select({ title: meeting.title, startsAt: meeting.startsAt }).from(meeting).where(eq(meeting.id, s.meetingId));
  return m ?? null;
}

async function setView(tx: Db, s: SetRow, tz: string) {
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
    title: setName({ meeting: await setMeeting(tx, s), forDate: s.forDate, createdAt: s.createdAt }, tz),
    forDate: s.forDate,
    meetingId: s.meetingId,
    published: s.published,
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
  forDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  meetingId: z.string().nullish(),
  published: z.boolean().optional(),
});

async function applyMeetingLink(ctx: ModuleContext, tx: Db, meetingId: string | null | undefined, selfId?: string) {
  if (!meetingId) return;
  const m = await ctx.meetings.get(meetingId);
  if (!m) throw new ORPCError('BAD_REQUEST', { message: 'Meeting not found' });
  const [other] = await tx.select({ id: songSet.id }).from(songSet).where(eq(songSet.meetingId, meetingId));
  if (other && other.id !== selfId) throw new ORPCError('BAD_REQUEST', { message: 'That meeting already has a set.' });
}

const sets = {
  list: api.can('songbook.access').handler(async ({ context }) => {
    const tz = (await context.community()).timezone;
    return context.tx(async (tx) => {
      const rows = await tx
        .select({
          id: songSet.id,
          createdAt: songSet.createdAt,
          meetingTitle: meeting.title,
          meetingStartsAt: meeting.startsAt,
          forDate: songSet.forDate,
          meetingId: songSet.meetingId,
          published: songSet.published,
          updatedAt: songSet.updatedAt,
          count: sql<number>`(select count(*)::int from songbook.set_item i where i.set_id = songbook.song_set.id)`,
          titles: sql<
            string[]
          >`coalesce((select array_agg(s.title order by i.position) from songbook.set_item i join songbook.song s on s.id = i.song_id where i.set_id = songbook.song_set.id), '{}')`,
        })
        .from(songSet)
        .leftJoin(meeting, eq(meeting.id, songSet.meetingId))
        .where(eq(songSet.communityId, context.communityId))
        .orderBy(desc(sql`coalesce(${songSet.forDate}::timestamptz, ${songSet.updatedAt})`));
      return rows.map(({ createdAt, meetingTitle, meetingStartsAt, ...r }) => ({
        ...r,
        title: setName(
          { meeting: meetingStartsAt ? { title: meetingTitle, startsAt: meetingStartsAt } : null, forDate: r.forDate, createdAt },
          tz,
        ),
      }));
    }, CROSS);
  }),

  get: api
    .can('songbook.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const tz = (await context.community()).timezone;
      const res = await context.tx(async (tx) => {
        const s = await loadSet(context, tx, input.id);
        return { s, view: await setView(tx, s, tz) };
      }, CROSS);
      return { ...res.view, canEdit: await canEditSet(context, res.s) };
    }),

  /**
   * The set bubble on the house church page. Members get the songs; anyone else gets title, artist, key and the CCLI footer,
   * and lyrics only for public domain songs. The server never sends a copyrighted body to a non-member.
   */
  page: api
    .page('set')
    .input(PageInput)
    .handler(async ({ context }) => {
      const setId = context.item.ref?.id;
      if (!setId) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
      const member = context.viewer.member;
      const res = await context.tx(async (tx) => {
        const [s] = await tx
          .select()
          .from(songSet)
          .where(and(eq(songSet.id, setId), eq(songSet.communityId, context.communityId)));
        if (!s || !s.published) return null;
        const church = await readChurch(tx, context);
        return { view: await setView(tx, s, church.timezone), church };
      }, CROSS);
      if (!res) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
      const { view, church } = res;
      const canChords = member && !!context.viewer.personId && (await context.personCan(context.viewer.personId, 'songbook.sets'));
      return {
        id: view.id,
        title: view.title,
        forDate: view.forDate,
        member,
        canChords,
        footer: { churchName: church.churchName, licenseNo: church.licenseNo, usageLine: church.usageLine },
        items: view.items.map(({ body, shared: _shared, unavailable: _u, ...it }) => {
          const open = member || isPublicDomain(it.copyright);
          return { ...it, body: open ? body : '', locked: !open };
        }),
      };
    }),

  create: api
    .can('songbook.sets')
    .input(
      z.object({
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
            forDate,
            meetingId: input.meetingId ?? null,
            updatedBy: context.user.personId,
          })
          .returning({ id: songSet.id });
        return { id: row!.id };
      });
    }),

  update: api.authed.input(SetPatch.extend({ id: z.string() })).handler(async ({ context, input }) => {
    const out = await context.tx(async (tx) => {
      const s = await loadSet(context, tx, input.id);
      if (!(await canEditSet(context, s))) throw new ORPCError('FORBIDDEN', { message: "You don't have permission to do that" });
      const patch: Partial<typeof songSet.$inferInsert> = { updatedBy: context.user.personId, updatedAt: new Date() };
      if (input.forDate !== undefined) patch.forDate = input.forDate ?? null;
      if (input.meetingId !== undefined) {
        await applyMeetingLink(context, tx, input.meetingId, s.id);
        patch.meetingId = input.meetingId ?? null;
        if (input.meetingId && input.forDate === undefined) {
          const m = await context.meetings.get(input.meetingId);
          if (m) patch.forDate = localDate((await readChurch(tx, context)).timezone, m.startsAt);
        }
      }
      if (input.published !== undefined) patch.published = input.published;
      await tx.update(songSet).set(patch).where(eq(songSet.id, s.id));
      return { id: s.id };
    });
    await syncSetPage(context, out.id); // publish, republish (name, date, meeting) or unpublish
    return out;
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
      const out = await context.tx(async (tx) => {
        const s = await loadSet(context, tx, input.id);
        if (!(await canEditSet(context, s))) throw new ORPCError('FORBIDDEN', { message: "You don't have permission to do that" });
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
      await syncSetPage(context, input.id); // the page shows the song count and first titles
      return out;
    }),

  delete: api.authed.input(z.object({ id: z.string() })).handler(async ({ context, input }) => {
    await context.tx(async (tx) => {
      const s = await loadSet(context, tx, input.id);
      if (!(await canEditSet(context, s))) throw new ORPCError('FORBIDDEN', { message: "You don't have permission to do that" });
      await tx.delete(songSet).where(eq(songSet.id, s.id));
    });
    await context.page.unpublish(`set:${input.id}`);
  }),

  /** Upcoming meetings a set can link to. Empty when the house church has no meetings. */
  meetings: api.can('songbook.sets').handler(async ({ context }) => {
    const from = new Date(context.now().getTime() - 24 * 3600 * 1000);
    const list = await context.meetings.list({ from, limit: 12 }).catch(() => []);
    if (list.length === 0) return [];
    const linked = await context.tx((tx) =>
      tx
        .select({ id: songSet.id, meetingId: songSet.meetingId })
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
    const tz = (await context.community()).timezone;
    return list.map((m) => ({
      id: m.id,
      title: m.title,
      /** The meeting's name in the church time zone, the same as a set linked to it is named. */
      label: meetingLabel(m, tz),
      startsAt: m.startsAt,
      endsAt: m.endsAt,
      setId: linked.find((l) => l.meetingId === m.id)?.id ?? null,
    }));
  }),
};

export const router = { songs, sets };
