/**
 * One-time import from the old Ministry Map SQLite file (copied off the Fly volume).
 * The old app runs SQLite in WAL mode: copy a VACUUM INTO snapshot, not the bare ministry.db.
 * See docs/migrate-ministry-map.md.
 * Run AFTER the Directory import. Idempotent: a re-run updates by old id (kept in the table ministry_map.import_map).
 *
 *   bun modules/ministry-map/scripts/import-sqlite.ts --db ./ministry-map.sqlite --community <uuid> [--out ./import-out] [--all-sessions] [--action-items] [--apply]
 *
 * By default only the current map comes over: people, tiers, D-Groups, order, descriptions and the
 * connections of the current session (the open one, else the latest). --all-sessions also brings every past
 * session (connections without a session land in "Legacy YYYY-MM" sessions). --action-items turns open old
 * action items into person notes.
 *
 * --community is required. Without --apply it is a dry run: everything runs in a transaction that is rolled back.
 * Review file: mm-import-review.csv in --out. Fill in `resolved_person_id` (a Directory person id) on a row and re-run:
 * that old person is linked to it. Old open action items become kernel notes ("Follow-up from <Month Year>: ...").
 *
 * The old app's column names are matched loosely (see COLS below). Unknown tables or columns are reported, not guessed at.
 */
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { community, note, person } from '@hct/kernel-sdk/db';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { connection, dgroup, importMap, placement, session, tier } from '../server/schema.ts';
import { DEFAULT_TIERS } from '../server/data.ts';
import {
  fullKey,
  fuzzyMatch,
  shortNameMatch,
  mapGender,
  mapTier,
  monthKeyOf,
  monthYear,
  parseCsv,
  pick,
  splitName,
  toCsv,
  toDate,
} from './import-lib.ts';

const COLS = {
  name: ['name', 'full_name'],
  gender: ['gender', 'side', 'section'],
  tier: ['tier', 'level'],
  group: ['group_id', 'dgroup_id'],
  order: ['display_order', 'sort', 'position'],
  description: ['description', 'notes', 'note'],
  updated: ['updated_at', 'created_at'],
  sessionId: ['session_id'],
  a: ['source_id', 'person_a', 'a_id', 'person1_id', 'from_id', 'a'],
  b: ['target_id', 'person_b', 'b_id', 'person2_id', 'to_id', 'b'],
  kind: ['type', 'kind', 'status'],
  month: ['month_key'],
  created: ['created_at'],
  closed: ['closed_at', 'ended_at'],
  done: ['done', 'completed', 'is_done'],
  text: ['text', 'description', 'title', 'note'],
  personRef: ['person_id'],
};

const args = process.argv.slice(2);
const arg = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const dbPath = arg('db');
// read the old app over its public JSON API instead of a copied SQLite file (no file upload needed)
const fromUrl = arg('from-url')?.replace(/\/+$/, '');
// --resolve <old person id>=<Directory person id> (or =new to create one), repeatable: link a review row without editing the CSV
const resolveArgs = args.flatMap((a, i) => (a === '--resolve' && args[i + 1] ? [args[i + 1]!] : []));
const communityArg = arg('community');
const apply = args.includes('--apply');
// default: only the current map (the open session, else the latest one) and its connections
const allSessions = args.includes('--all-sessions');
// default: old action items are not migrated; with this flag open ones become person notes
const withActionItems = args.includes('--action-items');
const outDir = arg('out') ?? './import-out';
if (!fromUrl && (!dbPath || !existsSync(dbPath))) {
  console.error(
    'Usage: bun import-sqlite.ts (--db <file.sqlite> | --from-url <old app url>) [--community <uuid>] [--out dir] [--resolve old=new ...] [--apply]',
  );
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

type Row = Record<string, unknown>;
const oldData: Record<string, Row[]> = {};
if (fromUrl) {
  if (args.includes('--all-sessions'))
    console.warn('Note: the old API lists connections per session, so connections with no session are not imported over --from-url.');
  const get = async (path: string) => {
    const res = await fetch(`${fromUrl}${path}`);
    if (!res.ok) throw new Error(`GET ${fromUrl}${path}: ${res.status}`);
    return res.json() as Promise<Row[] & Row>;
  };
  // the old API's camelCase fields, renamed to its SQLite column names
  oldData.people = (await get('/api/people')).map((p) => ({
    id: p.id,
    name: p.name,
    gender: p.gender,
    tier: p.tier,
    group_id: p.groupId || null,
    description: p.description ?? '',
    display_order: p.displayOrder ?? 0,
    updated_at: p.updatedAt,
  }));
  oldData.groups = (await get('/api/groups')).map((g) => ({ id: g.id, name: g.name, gender: g.gender }));
  const sessions = (await get('/api/sessions')).map((x) => ({
    id: x.id,
    name: x.name,
    started_at: x.startedAt,
    closed_at: x.closedAt,
    status: x.status,
  }));
  oldData.sessions = sessions;
  // connections of the current session only, unless --all-sessions (the same pick the import makes below)
  const open = sessions.find((x) => x.status === 'open');
  const latest = [...sessions].sort((x, y) => String(y.started_at ?? '').localeCompare(String(x.started_at ?? '')))[0];
  const wantedIds = args.includes('--all-sessions') ? sessions.map((x) => x.id) : [(open ?? latest)?.id].filter(Boolean);
  oldData.connections = [];
  for (const sid of wantedIds) {
    const detail = await get(`/api/sessions/${encodeURIComponent(String(sid))}`);
    for (const c of (detail.connections as Row[]) ?? [])
      oldData.connections.push({
        id: c.id,
        source_id: c.source,
        target_id: c.target,
        type: c.type,
        note: c.note ?? '',
        created_at: c.createdAt,
        session_id: sid,
      });
  }
  if (args.includes('--action-items'))
    oldData.action_items = (await get('/api/actions')).map((a) => ({
      id: a.id,
      person_id: a.personId || null,
      text: a.text,
      status: a.status,
      created_at: a.createdAt,
      session_id: a.sessionId,
    }));
} else {
  const old = new Database(dbPath!, { readonly: true });
  for (const { name } of old.query("select name from sqlite_master where type='table'").all() as { name: string }[])
    oldData[name] = old.query(`select * from ${name}`).all() as Row[];
}
const rows = (t: string) => oldData[t] ?? [];
const firstTable = (...names: string[]) => names.find((n) => n in oldData) ?? names[0]!;
console.log('Old tables:', Object.keys(oldData).join(', '), fromUrl ? `(from ${fromUrl})` : '');

type MapKind = 'people' | 'groups' | 'sessions' | 'notes' | 'legacy' | 'actions';
const idMap: Record<MapKind, Record<string, string>> = { people: {}, groups: {}, sessions: {}, notes: {}, legacy: {}, actions: {} };
const reviewFile = join(outDir, 'mm-import-review.csv');
// CSV rows first, then --resolve flags, so a flag wins for the same old id
const resolved = [
  ...(existsSync(reviewFile) ? parseCsv(readFileSync(reviewFile, 'utf8')).filter((r) => r.old_id && r.resolved_person_id?.trim()) : []),
  ...resolveArgs.map((x) => {
    const [old_id, resolved_person_id] = x.split('=');
    return { old_id: old_id ?? '', resolved_person_id: resolved_person_id ?? '', name: '', reason: '--resolve', candidates: '' };
  }),
];

class DryRun extends Error {}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);

const counts = {
  peopleLinked: 0,
  peopleCreated: 0,
  peopleReview: 0,
  groups: 0,
  placements: 0,
  notes: 0,
  sessions: 0,
  legacySessions: 0,
  connections: 0,
  connectionsSkipped: 0,
  connectionsRemoved: 0,
  actionItemNotes: 0,
  actionItemsSkipped: 0,
};
const review: Record<string, unknown>[] = [];
const linkedNames: string[] = [];
const createdNames: string[] = [];
const perSession: Record<string, number> = {};

try {
  await db.transaction(async (tx) => {
    let communityId = communityArg;
    if (!communityId) {
      const all = await tx.select({ id: community.id, name: community.name }).from(community).where(isNull(community.archivedAt));
      if (all.length !== 1) {
        throw new Error(`Pass --community <id>. House churches: ${all.map((c) => `${c.name} (${c.id})`).join('; ')}`);
      }
      communityId = all[0]!.id;
      console.log(`House church: ${all[0]!.name} (${communityId})`);
    }
    // row level security: the importer may run as the app role
    await tx.execute(sql`select set_config('app.community_id', ${communityId}, true)`);
    for (const m of await tx.select().from(importMap).where(eq(importMap.communityId, communityId))) {
      if (m.kind in idMap) idMap[m.kind as MapKind][m.oldId] = m.newId;
    }
    // tiers (the tool seeds them on first open; do the same here)
    if (!(await tx.select({ id: tier.id }).from(tier).where(eq(tier.communityId, communityId)).limit(1)).length) {
      await tx.insert(tier).values(DEFAULT_TIERS.map((t, i) => ({ ...t, communityId, sort: i })));
    }
    const tiers = new Map((await tx.select().from(tier).where(eq(tier.communityId, communityId))).map((t) => [t.name, t.id]));
    const directory = await tx
      .select()
      .from(person)
      .where(and(eq(person.communityId, communityId), isNull(person.archivedAt)));

    /* 1-2. people and gender */
    const oldPeople = rows(firstTable('people', 'persons', 'members'));
    const personOf = new Map<string, string>(); // old id -> new person id
    const forceNew = new Set<string>(); // --resolve <old id>=new: create a new person for this one
    for (const r of resolved) {
      const oldId = String(r.old_id);
      const target = String(r.resolved_person_id ?? '').trim();
      const holder = Object.entries(idMap.people).find(([o, n]) => n === target && o !== oldId);
      if (target.toLowerCase() === 'new') forceNew.add(oldId);
      else if (!directory.some((p) => p.id === target))
        console.warn(`resolved_person_id ${target} for old id ${oldId} is not a Directory person here; ignored`);
      else if (holder) console.warn(`${target} is already linked to old id ${holder[0]}; resolve for old id ${oldId} ignored`);
      else idMap.people[oldId] = target;
    }
    // candidates per old person, so two old people who would link to the same Directory person both go to review.
    // People linked in an earlier run (or by --resolve) count as a claim, so no one is linked by elimination.
    const candidatesOf = new Map<string, { kind: 'exact' | 'short' | 'fuzzy'; list: typeof directory }>();
    const claims = new Map<string, number>();
    const exactClaims = new Map<string, number>();
    for (const n of Object.values(idMap.people)) {
      claims.set(n, (claims.get(n) ?? 0) + 1);
      exactClaims.set(n, (exactClaims.get(n) ?? 0) + 1);
    }
    for (const r of oldPeople) {
      const oldId = String(r.id);
      const full = String(pick(r, COLS.name) ?? '').trim();
      if (!full || idMap.people[oldId] || forceNew.has(oldId)) continue;
      const { first, last } = splitName(full);
      const g = mapGender(pick(r, COLS.gender));
      const sameGender = (p: (typeof directory)[number]) => !(g && mapGender(p.gender) && mapGender(p.gender) !== g);
      // an exact full name links whatever the gender (a conflict is reported below); short and fuzzy hits must agree
      const exact = directory.filter((p) => fullKey(p.firstName, p.lastName) === fullKey(first, last));
      const short = exact.length
        ? []
        : directory.filter((p) => sameGender(p) && shortNameMatch({ first, last }, { first: p.firstName, last: p.lastName }));
      const fuzzy =
        exact.length || short.length
          ? []
          : directory.filter((p) => sameGender(p) && fuzzyMatch({ first, last }, { first: p.firstName, last: p.lastName }));
      const c = exact.length
        ? { kind: 'exact' as const, list: exact }
        : short.length
          ? { kind: 'short' as const, list: short }
          : { kind: 'fuzzy' as const, list: fuzzy };
      candidatesOf.set(oldId, c);
      if (c.list.length === 1 && c.kind !== 'fuzzy') claims.set(c.list[0]!.id, (claims.get(c.list[0]!.id) ?? 0) + 1);
      if (c.list.length === 1 && c.kind === 'exact') exactClaims.set(c.list[0]!.id, (exactClaims.get(c.list[0]!.id) ?? 0) + 1);
    }
    for (const r of oldPeople) {
      const oldId = String(r.id);
      const full = String(pick(r, COLS.name) ?? '').trim();
      if (!full) continue;
      const { first, last } = splitName(full);
      const gender = mapGender(pick(r, COLS.gender));
      // the old Invite and Intercede tiers are people we pray for or invite; everyone else attends
      const oldTier = mapTier(pick(r, COLS.tier));
      const status = oldTier === 'Invite' || oldTier === 'Intercede' || !oldTier ? 'not_attending' : 'member';
      let id = idMap.people[oldId];
      if (!id) {
        const c = candidatesOf.get(oldId) ?? { kind: 'fuzzy' as const, list: [] };
        // a single exact match wins over short-name claims on the same person; only another exact claim blocks it
        const one = c.list.length === 1 ? c.list[0]!.id : '';
        const shared = !!one && ((c.kind === 'exact' ? exactClaims.get(one) : claims.get(one)) ?? 0) > 1;
        if (c.list.length > 1 || (c.kind === 'fuzzy' && c.list.length) || shared) {
          review.push({
            old_id: oldId,
            name: full,
            reason: shared ? 'several old people match this one person' : c.kind === 'fuzzy' ? 'fuzzy match' : 'several Directory matches',
            resolved_person_id: '',
            candidates: c.list.map((p) => `${p.firstName} ${p.lastName} (${p.id})`).join('; '),
          });
          counts.peopleReview++;
          continue;
        }
        if (c.list.length === 1) {
          const m = c.list[0]!;
          id = m.id;
          counts.peopleLinked++;
          linkedNames.push(`${full} = ${m.firstName} ${m.lastName}`.trim());
        } else {
          const [p] = await tx.insert(person).values({ communityId, firstName: first, lastName: last, gender, status }).returning();
          id = p!.id;
          directory.push(p!);
          counts.peopleCreated++;
          createdNames.push(`${full} (${status === 'member' ? 'Member' : 'Not attending'})`);
        }
        idMap.people[oldId] = id;
      }
      personOf.set(oldId, id);
      const dir = directory.find((p) => p.id === id);
      if (gender && dir) {
        if (!dir.gender) await tx.update(person).set({ gender }).where(eq(person.id, id));
        else if ((mapGender(dir.gender) ?? dir.gender.toLowerCase()) !== gender)
          review.push({
            old_id: oldId,
            name: full,
            reason: 'gender conflict',
            resolved_person_id: '',
            candidates: `Directory has "${dir.gender}", old app has "${gender}". Directory kept.`,
          });
      }
    }

    /* 3. groups, placements, order */
    const groupOf = new Map<string, string>();
    for (const g of rows(firstTable('groups', 'dgroups', 'd_groups'))) {
      const oldId = String(g.id);
      const name = String(pick(g, COLS.name) ?? 'Group');
      const split = mapGender(pick(g, COLS.gender)) ?? '';
      let id = idMap.groups[oldId];
      if (id)
        await tx
          .update(dgroup)
          .set({ name, splitValue: split, sort: Number(pick(g, COLS.order) ?? 0) })
          .where(eq(dgroup.id, id));
      else {
        const [n] = await tx
          .insert(dgroup)
          .values({ communityId, name, splitValue: split, sort: Number(pick(g, COLS.order) ?? 0) })
          .returning();
        id = n!.id;
        idMap.groups[oldId] = id;
      }
      groupOf.set(oldId, id);
      counts.groups++;
    }
    for (const r of oldPeople) {
      const pid = personOf.get(String(r.id));
      const tierName = mapTier(pick(r, COLS.tier));
      const tierId = tierName ? tiers.get(tierName) : undefined;
      if (!pid || !tierId) continue;
      const g = pick<string | number>(r, COLS.group);
      const dgroupId = tierName === 'D-Group' && g !== undefined ? (groupOf.get(String(g)) ?? null) : null;
      const sort = Number(pick(r, COLS.order) ?? 0);
      await tx
        .insert(placement)
        .values({ personId: pid, communityId, tierId, dgroupId, sort })
        .onConflictDoUpdate({ target: placement.personId, set: { tierId, dgroupId, sort, updatedAt: new Date() } });
      counts.placements++;
      /* 4. description -> one kernel note dated at updated_at */
      const desc = String(pick(r, COLS.description) ?? '').trim();
      const noteId = idMap.notes[String(r.id)];
      if (desc && !noteId) {
        const [n] = await tx
          .insert(note)
          .values({
            communityId,
            personId: pid,
            authorId: null,
            body: desc,
            visibility: 'leaders',
            createdAt: toDate(pick(r, COLS.updated)) ?? new Date(),
          })
          .returning({ id: note.id });
        idMap.notes[String(r.id)] = n!.id;
        counts.notes++;
      } else if (desc && noteId !== '1') {
        // re-run: keep the note in step with the old description
        await tx.update(note).set({ body: desc }).where(eq(note.id, noteId!));
      }
    }

    /* 5. sessions and connections (only the current session unless --all-sessions) */
    const sessionOf = new Map<string, string>();
    const oldSessions = rows(firstTable('sessions', 'meetings'));
    const current =
      oldSessions.find((s) => String(s.status ?? '').toLowerCase() === 'open') ??
      [...oldSessions].sort(
        (x, y) =>
          (toDate(pick(y, ['started_at', 'created_at']))?.getTime() ?? 0) - (toDate(pick(x, ['started_at', 'created_at']))?.getTime() ?? 0),
      )[0];
    if (!allSessions) console.log('Current session:', current ? `${String(current.name ?? '')} (${String(current.id)})` : 'none');
    const wanted = allSessions ? oldSessions : current ? [current] : [];
    if (!allSessions) {
      // current map only: drop sessions an earlier run imported that are no longer the current one
      const keep = new Set(wanted.map((s) => String(s.id)));
      const stale = [
        ...Object.entries(idMap.sessions)
          .filter(([oldId]) => !keep.has(oldId))
          .map(([oldId, newId]) => ['sessions', oldId, newId] as const),
        ...Object.entries(idMap.legacy).map(([oldId, newId]) => ['legacy', oldId, newId] as const),
      ];
      if (stale.length) {
        await tx.delete(session).where(
          inArray(
            session.id,
            stale.map((x) => x[2]),
          ),
        );
        for (const [kind, oldId] of stale) {
          delete idMap[kind][oldId];
          await tx
            .delete(importMap)
            .where(and(eq(importMap.communityId, communityId), eq(importMap.kind, kind), eq(importMap.oldId, oldId)));
        }
        console.log(`Removed ${stale.length} session(s) imported earlier that are not the current one.`);
      }
    }
    for (const s of wanted) {
      const oldId = String(s.id);
      const closedAt = toDate(pick(s, COLS.closed));
      const isOpen = String(s.status ?? '').toLowerCase() === 'open' || (s.status === undefined && !closedAt && !s.closed);
      const startedAt = toDate(pick(s, ['started_at', 'created_at'])) ?? new Date();
      let id = idMap.sessions[oldId];
      const vals = {
        name: String(s.name ?? '').trim() || `Session ${monthYear(startedAt)}`,
        startedAt,
        closedAt: isOpen ? null : (closedAt ?? startedAt),
        status: isOpen ? ('open' as const) : ('closed' as const),
      };
      // one open session per house church: close any other (an earlier current session, or one started in the new app)
      if (isOpen)
        await tx
          .update(session)
          .set({ status: 'closed', closedAt: new Date() })
          .where(and(eq(session.communityId, communityId), eq(session.status, 'open'), id ? ne(session.id, id) : undefined));
      if (id) await tx.update(session).set(vals).where(eq(session.id, id));
      else {
        const [n] = await tx
          .insert(session)
          .values({ communityId, ...vals })
          .returning();
        id = n!.id;
        idMap.sessions[oldId] = id;
      }
      sessionOf.set(oldId, id);
      counts.sessions++;
    }
    const seen = new Set<string>(); // connection ids present in the old file this run
    for (const c of rows(firstTable('connections', 'links'))) {
      if (!allSessions && !sessionOf.has(String(pick(c, COLS.sessionId)))) continue; // not the current session
      const a = personOf.get(String(pick(c, COLS.a)));
      const b = personOf.get(String(pick(c, COLS.b)));
      if (!a || !b) {
        counts.connectionsSkipped++;
        const oa = String(pick(c, COLS.a));
        const ob = String(pick(c, COLS.b));
        review.push({
          old_id: !a ? oa : ob,
          name: `connection ${oa} - ${ob}`,
          reason: 'connection skipped: a person was not imported (resolve the person, then re-run)',
          resolved_person_id: '',
          candidates: '',
        });
        continue;
      }
      if (a === b) continue;
      let sid = sessionOf.get(String(pick(c, COLS.sessionId)));
      if (!sid) {
        const key = monthKeyOf(pick(c, COLS.month), pick(c, COLS.created));
        sid = idMap.legacy[key];
        if (!sid) {
          const d = toDate(pick(c, COLS.created)) ?? new Date();
          const [n] = await tx
            .insert(session)
            .values({ communityId, name: `Legacy ${key}`, startedAt: d, closedAt: d, status: 'closed' })
            .returning();
          sid = n!.id;
          idMap.legacy[key] = sid;
          counts.legacySessions++;
        }
      }
      const kindText = String(pick(c, COLS.kind) ?? 'established').toLowerCase();
      const kind = kindText.includes('plan') ? 'planned' : 'connection';
      const [x, y] = a < b ? [a, b] : [b, a];
      const res = await tx
        .insert(connection)
        .values({ communityId, sessionId: sid, aId: x, bId: y, kind, note: String(c.note ?? '') })
        .onConflictDoUpdate({
          target: [connection.sessionId, connection.aId, connection.bId],
          set: { kind, note: String(c.note ?? '') },
        })
        .returning({ id: connection.id });
      seen.add(res[0]!.id);
      counts.connections++;
      perSession[sid] = (perSession[sid] ?? 0) + 1;
    }
    // re-run: connections removed in the old app since the last run go away here too
    const imported = [...sessionOf.values()];
    if (imported.length) {
      const existing = await tx.select({ id: connection.id }).from(connection).where(inArray(connection.sessionId, imported));
      const gone = existing.map((x) => x.id).filter((x) => !seen.has(x));
      if (gone.length) await tx.delete(connection).where(inArray(connection.id, gone));
      counts.connectionsRemoved = gone.length;
    }

    /* 6. open action items become notes: "Follow-up from <Month Year>: ..." (done items are dropped) */
    for (const a of withActionItems ? rows(firstTable('action_items', 'actions')) : []) {
      const done = pick(a, COLS.done);
      if (done === 1 || done === true || done === '1' || String(a.status ?? '').toLowerCase() === 'done') continue;
      const oldId = String(a.id);
      if (idMap.actions[oldId]) continue;
      const pid = personOf.get(String(pick(a, COLS.personRef)));
      const text = String(pick(a, COLS.text) ?? '').trim();
      if (!pid || !text) {
        counts.actionItemsSkipped++;
        review.push({
          old_id: String(pick(a, COLS.personRef) ?? ''),
          name: `action item ${oldId}`,
          reason: pick(a, COLS.personRef) ? 'action item skipped: person not imported' : 'action item skipped: not linked to a person',
          resolved_person_id: '',
          candidates: text,
        });
        continue;
      }
      const created = toDate(pick(a, COLS.created));
      await tx.insert(note).values({
        communityId,
        personId: pid,
        authorId: null,
        body: `Follow-up from ${monthYear(created)}: ${text}`,
        visibility: 'leaders',
        createdAt: created ?? new Date(),
      });
      idMap.actions[oldId] = '1';
      counts.actionItemNotes++;
    }
    // persist the old id -> new id map (rolled back with everything else on a dry run)
    for (const kind of Object.keys(idMap) as MapKind[]) {
      for (const [oldId, newId] of Object.entries(idMap[kind])) {
        await tx
          .insert(importMap)
          .values({ communityId, kind, oldId, newId })
          .onConflictDoUpdate({ target: [importMap.communityId, importMap.kind, importMap.oldId], set: { newId } });
      }
    }
    if (!apply) throw new DryRun();
  });
} catch (e) {
  if (!(e instanceof DryRun)) {
    console.error(e);
    process.exit(1);
  }
}

// a dry run does not save resolutions in the database, so keep the filled-in rows for the next run
if (!apply) {
  const still = new Set(review.map((r) => String(r.old_id)));
  for (const r of resolved) if (r.reason !== '--resolve' && !still.has(String(r.old_id))) review.unshift(r);
}
writeFileSync(reviewFile, toCsv(review, ['old_id', 'name', 'reason', 'resolved_person_id', 'candidates']));
console.log(apply ? 'APPLIED.' : 'DRY RUN (nothing written to the database).', JSON.stringify(counts, null, 1));
console.log('Connections per session:', JSON.stringify(Object.values(perSession)));
if (linkedNames.length) console.log(`Matched to existing people (${linkedNames.length}):`, linkedNames.join(', '));
if (createdNames.length) console.log(`New people (${createdNames.length}):`, createdNames.join(', '));
for (const r of review) console.log(`REVIEW ${String(r.old_id)} | ${String(r.name)} | ${String(r.reason)} | ${String(r.candidates)}`);
console.log(`Review file: ${reviewFile} (${review.length} rows). Fill in resolved_person_id and re-run to link them.`);
await pool.end();
