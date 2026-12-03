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
import { note, person } from '@hct/kernel-sdk/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { connection, dgroup, importMap, placement, session, tier } from '../server/schema.ts';
import { DEFAULT_TIERS } from '../server/data.ts';
import { fullKey, fuzzyMatch, mapGender, mapTier, monthKeyOf, monthYear, parseCsv, pick, splitName, toCsv, toDate } from './import-lib.ts';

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
const communityArg = arg('community');
const apply = args.includes('--apply');
// default: only the current map (the open session, else the latest one) and its connections
const allSessions = args.includes('--all-sessions');
// default: old action items are not migrated; with this flag open ones become person notes
const withActionItems = args.includes('--action-items');
const outDir = arg('out') ?? './import-out';
if (!dbPath || !existsSync(dbPath) || !communityArg) {
  console.error('Usage: bun import-sqlite.ts --db <file.sqlite> --community <uuid> [--out dir] [--apply]');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const old = new Database(dbPath, { readonly: true });
const tables = new Set((old.query("select name from sqlite_master where type='table'").all() as { name: string }[]).map((t) => t.name));
const rows = (t: string) => (tables.has(t) ? (old.query(`select * from ${t}`).all() as Record<string, unknown>[]) : []);
const firstTable = (...names: string[]) => names.find((n) => tables.has(n)) ?? names[0]!;
console.log('Old tables:', [...tables].join(', '));

type MapKind = 'people' | 'groups' | 'sessions' | 'notes' | 'legacy' | 'actions';
const idMap: Record<MapKind, Record<string, string>> = { people: {}, groups: {}, sessions: {}, notes: {}, legacy: {}, actions: {} };
const reviewFile = join(outDir, 'mm-import-review.csv');
const resolved = existsSync(reviewFile)
  ? parseCsv(readFileSync(reviewFile, 'utf8')).filter((r) => r.old_id && r.resolved_person_id?.trim())
  : [];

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
  actionItemNotes: 0,
  actionItemsSkipped: 0,
};
const review: Record<string, unknown>[] = [];
const perSession: Record<string, number> = {};

try {
  await db.transaction(async (tx) => {
    const communityId = communityArg as string;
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
    for (const r of resolved) {
      if (directory.some((p) => p.id === r.resolved_person_id?.trim()))
        idMap.people[r.old_id as string] = (r.resolved_person_id as string).trim();
      else console.warn(`resolved_person_id ${r.resolved_person_id} for old id ${r.old_id} is not a Directory person here; ignored`);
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
        const exact = directory.filter((p) => fullKey(p.firstName, p.lastName) === fullKey(first, last));
        const fuzzy = exact.length ? [] : directory.filter((p) => fuzzyMatch({ first, last }, { first: p.firstName, last: p.lastName }));
        if (exact.length > 1 || fuzzy.length > 0) {
          review.push({
            old_id: oldId,
            name: full,
            reason: exact.length > 1 ? 'several Directory matches' : 'fuzzy match',
            resolved_person_id: '',
            candidates: (exact.length ? exact : fuzzy).map((p) => `${p.firstName} ${p.lastName} (${p.id})`).join('; '),
          });
          counts.peopleReview++;
          continue;
        }
        if (exact.length === 1) {
          id = exact[0]!.id;
          counts.peopleLinked++;
        } else {
          const [p] = await tx.insert(person).values({ communityId, firstName: first, lastName: last, gender, status }).returning();
          id = p!.id;
          directory.push(p!);
          counts.peopleCreated++;
        }
        idMap.people[oldId] = id;
      }
      personOf.set(oldId, id);
      const dir = directory.find((p) => p.id === id);
      if (gender && dir) {
        if (!dir.gender) await tx.update(person).set({ gender }).where(eq(person.id, id));
        else if (dir.gender.toLowerCase() !== gender)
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
      if (desc && !idMap.notes[String(r.id)]) {
        await tx.insert(note).values({
          communityId,
          personId: pid,
          authorId: null,
          body: desc,
          visibility: 'leaders',
          createdAt: toDate(pick(r, COLS.updated)) ?? new Date(),
        });
        idMap.notes[String(r.id)] = '1';
        counts.notes++;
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
    for (const s of allSessions ? oldSessions : current ? [current] : []) {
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
      if (id) await tx.update(session).set({ name: vals.name }).where(eq(session.id, id));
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
        .onConflictDoNothing()
        .returning({ id: connection.id });
      if (res.length) {
        counts.connections++;
        perSession[sid] = (perSession[sid] ?? 0) + 1;
      }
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

writeFileSync(reviewFile, toCsv(review, ['old_id', 'name', 'reason', 'resolved_person_id', 'candidates']));
console.log(apply ? 'APPLIED.' : 'DRY RUN (nothing written to the database).', JSON.stringify(counts, null, 1));
console.log('Connections per session:', JSON.stringify(Object.values(perSession)));
console.log(`Review file: ${reviewFile} (${review.length} rows). Fill in resolved_person_id and re-run to link them.`);
await pool.end();
