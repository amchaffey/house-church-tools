import { ORPCError, api } from '@hct/kernel-sdk';
import type { Db, ModuleContext } from '@hct/kernel-sdk';
import { and, asc, church, desc, eq, ilike, inArray, isNull, or, sql, uuidv7 } from '@hct/kernel-sdk/db';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { SongInput, normTitle } from '../shared/index.ts';
import { setItem, song, songSet } from './schema.ts';

const CROSS = { crossCommunity: true } as const;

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
async function usage(tx: Db, today: string) {
  const rows = await tx
    .select({
      songId: setItem.songId,
      key: setItem.key,
      day: sql<string>`coalesce(${songSet.forDate}, (${songSet.updatedAt} at time zone 'UTC')::date)::text`,
      updatedAt: songSet.updatedAt,
    })
    .from(setItem)
    .innerJoin(songSet, eq(songSet.id, setItem.setId))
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
        const u = await usage(tx, localDate(ch.timezone, context.now()));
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
                sql`exists (select 1 from songbook.set_item i where i.song_id = songbook.song.id)`,
              ),
            ),
          );
        if (!s) return null;
        const ch = await readChurch(tx, context);
        const u = await usage(tx, localDate(ch.timezone, context.now()));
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

  create: api
    .can('songbook.add')
    .input(SongInput)
    .handler(async ({ context, input }) => {
      const [row] = await context.tx(
        (tx) =>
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
        CROSS,
      );
      return { id: row!.id };
    }),

  update: api.authed.input(SongInput.extend({ id: z.string() })).handler(async ({ context, input }) => {
    const cid = context.communityId;
    const isAdmin = await context.can('church.admin');
    return context.tx(async (tx) => {
      const [s] = await tx
        .select({ communityId: song.communityId, createdBy: song.createdBy, shared: song.shared })
        .from(song)
        .where(and(eq(song.id, input.id), or(eq(song.communityId, cid), eq(song.shared, true))));
      if (!s) throw new ORPCError('NOT_FOUND', { message: 'Song not found' });
      if (!(await canEditSong(context, s))) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      const own = s.communityId === cid;
      const patch = {
        ...songValues(input),
        updatedBy: context.user.personId,
        updatedAt: new Date(),
        ...(own || isAdmin ? { shared: input.shared } : {}),
      };
      await tx
        .update(song)
        .set(patch)
        .where(and(eq(song.id, input.id), or(eq(song.communityId, cid), eq(song.shared, true))));
      return { id: input.id };
    }, CROSS);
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
    const cid = context.communityId;
    const isAdmin = await context.can('church.admin');
    await context.tx(async (tx) => {
      const [s] = await tx
        .select({ communityId: song.communityId, createdBy: song.createdBy })
        .from(song)
        .where(and(eq(song.id, input.id), or(eq(song.communityId, cid), eq(song.shared, true))));
      if (!s) throw new ORPCError('NOT_FOUND', { message: 'Song not found' });
      const ok = s.communityId === cid ? await canEditSong(context, s) : isAdmin;
      if (!ok) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      await tx
        .update(song)
        .set({ archivedAt: input.archived ? new Date() : null, updatedBy: context.user.personId, updatedAt: new Date() })
        .where(and(eq(song.id, input.id), or(eq(song.communityId, cid), eq(song.shared, true))));
    }, CROSS);
  }),

  /** Share with all house churches or take back. The owner's editors, or a church admin. */
  setShared: api.authed.input(z.object({ id: z.string(), shared: z.boolean() })).handler(async ({ context, input }) => {
    const cid = context.communityId;
    const isAdmin = await context.can('church.admin');
    await context.tx(async (tx) => {
      const [s] = await tx
        .select({ communityId: song.communityId, createdBy: song.createdBy })
        .from(song)
        .where(and(eq(song.id, input.id), or(eq(song.communityId, cid), eq(song.shared, true))));
      if (!s) throw new ORPCError('NOT_FOUND', { message: 'Song not found' });
      const ok = s.communityId === cid ? await canEditSong(context, s) : isAdmin;
      if (!ok) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
      await tx
        .update(song)
        .set({ shared: input.shared, updatedBy: context.user.personId, updatedAt: new Date() })
        .where(and(eq(song.id, input.id), or(eq(song.communityId, cid), eq(song.shared, true))));
    }, CROSS);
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
      archived: sql<boolean>`${song.archivedAt} is not null`,
    })
    .from(setItem)
    .innerJoin(song, eq(song.id, setItem.songId))
    .where(eq(setItem.setId, s.id))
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
        .orderBy(desc(songSet.pinned), desc(sql`coalesce(${songSet.forDate}::timestamptz, ${songSet.updatedAt})`));
      return rows;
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
        .where(and(eq(songSet.pinned, true), or(isNull(songSet.forDate), sql`${songSet.forDate} >= ${today}`)));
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
        const ids = [...new Set(input.items.map((i) => i.songId))];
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
          inArray(
            songSet.meetingId,
            list.map((m) => m.id),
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
  run: api
    .can('church.admin')
    .input(
      z.object({ songs: z.array(ImportSongSchema).max(3000), groups: z.array(z.string()).nullish(), dryRun: z.boolean().default(false) }),
    )
    .handler(async ({ context, input }) => {
      const wanted = input.songs.filter((s) => s.scope === 'global' || !input.groups || input.groups.includes(s.group ?? ''));
      return context.tx(async (tx) => {
        const existing = await tx
          .select({ title: song.title, ccli: song.ccliSongNo })
          .from(song)
          .where(or(eq(song.communityId, context.communityId), eq(song.shared, true)));
        const titles = new Set(existing.map((e) => normTitle(e.title)));
        const ccli = new Set(existing.flatMap((e) => (e.ccli ? [e.ccli] : [])));
        const skipped: { title: string; reason: string }[] = [];
        const toAdd: typeof wanted = [];
        for (const s of wanted) {
          const t = normTitle(s.title);
          if (s.ccliSongNo && ccli.has(s.ccliSongNo)) skipped.push({ title: s.title, reason: 'Same CCLI song number' });
          else if (titles.has(t)) skipped.push({ title: s.title, reason: 'Same title' });
          else {
            toAdd.push(s);
            titles.add(t);
            if (s.ccliSongNo) ccli.add(s.ccliSongNo);
          }
        }
        if (!input.dryRun)
          for (let i = 0; i < toAdd.length; i += 100)
            await tx.insert(song).values(
              toAdd.slice(i, i + 100).map((s) => ({
                communityId: context.communityId,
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
        return { added: toAdd.length, shared: toAdd.filter((s) => s.scope === 'global').length, skipped, dryRun: input.dryRun };
      }, CROSS);
    }),
};

export const router = { songs, sets, import: importRoutes };
