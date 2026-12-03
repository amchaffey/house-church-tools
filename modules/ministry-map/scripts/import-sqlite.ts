/**
 * One-time import from the old Ministry Map SQLite file (copied off the Fly volume).
 * Run AFTER the Directory import. Idempotent: a re-run updates by old id (kept in a JSON mapping file).
 *
 *   bun modules/ministry-map/scripts/import-sqlite.ts --db ./ministry-map.sqlite [--community <uuid>] [--out ./import-out] [--apply]
 *
 * Without --apply it is a dry run: everything runs in a transaction that is rolled back; you get the counts and the files.
 * Files written to --out: mm-import-review.csv (people to resolve by hand), mm-import-action-items.csv (open old action
 * items, for the Agenda tool to import later), mm-import-map.json (old id -> new id; keep it for re-runs).
 *
 * The old app's column names are matched loosely (see COLS below). Unknown tables or columns are reported, not guessed at.
 */
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { community, note, person } from '@hct/kernel-sdk/db';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { connection, dgroup, placement, session, tier } from '../server/schema.ts';
import { DEFAULT_TIERS } from '../server/data.ts';
import { fullKey, fuzzyMatch, mapGender, mapTier, monthKeyOf, norm, pick, splitName, toCsv, toDate } from './import-lib.ts';

const COLS = {
  name: ['name', 'full_name'],
  gender: ['gender', 'side', 'section'],
  tier: ['tier', 'level'],
  group: ['group_id', 'dgroup_id'],
  order: ['display_order', 'sort', 'position'],
  description: ['description', 'notes', 'note'],
  updated: ['updated_at', 'created_at'],
  sessionId: ['session_id'],
  a: ['person_a', 'a_id', 'person1_id', 'from_id', 'a'],
  b: ['person_b', 'b_id', 'person2_id', 'to_id', 'b'],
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
const apply = args.includes('--apply');
const outDir = arg('out') ?? './import-out';
if (!dbPath || !existsSync(dbPath)) {
  console.error('Usage: bun import-sqlite.ts --db <file.sqlite> [--community <uuid>] [--out dir] [--apply]');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const old = new Database(dbPath, { readonly: true });
const tables = new Set((old.query("select name from sqlite_master where type='table'").all() as { name: string }[]).map((t) => t.name));
const rows = (t: string) => (tables.has(t) ? (old.query(`select * from ${t}`).all() as Record<string, unknown>[]) : []);
const firstTable = (...names: string[]) => names.find((n) => tables.has(n)) ?? names[0]!;
console.log('Old tables:', [...tables].join(', '));

const mapFile = join(outDir, 'mm-import-map.json');
type MapFile = {
  people: Record<string, string>;
  groups: Record<string, string>;
  sessions: Record<string, string>;
  notes: Record<string, true>;
  legacy: Record<string, string>;
};
const idMap: MapFile = existsSync(mapFile)
  ? JSON.parse(readFileSync(mapFile, 'utf8'))
  : { people: {}, groups: {}, sessions: {}, notes: {}, legacy: {} };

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
  actionItems: 0,
};
const review: Record<string, unknown>[] = [];
const actionItems: Record<string, unknown>[] = [];
const perSession: Record<string, number> = {};

try {
  await db.transaction(async (tx) => {
    const communityId = arg('community') ?? (await tx.select().from(community).limit(1))[0]?.id;
    if (!communityId) throw new Error('No house church found. Pass --community.');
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
    for (const r of oldPeople) {
      const oldId = String(r.id);
      const full = String(pick(r, COLS.name) ?? '').trim();
      if (!full) continue;
      const { first, last } = splitName(full);
      const gender = mapGender(pick(r, COLS.gender));
      let id = idMap.people[oldId];
      if (!id) {
        const exact = directory.filter((p) => fullKey(p.firstName, p.lastName) === fullKey(first, last));
        const fuzzy = exact.length ? [] : directory.filter((p) => fuzzyMatch({ first, last }, { first: p.firstName, last: p.lastName }));
        if (exact.length > 1 || fuzzy.length > 0) {
          review.push({
            old_id: oldId,
            name: full,
            reason: exact.length > 1 ? 'several Directory matches' : 'fuzzy match',
            candidates: (exact.length ? exact : fuzzy).map((p) => `${p.firstName} ${p.lastName} (${p.id})`).join('; '),
          });
          counts.peopleReview++;
          continue;
        }
        if (exact.length === 1) {
          id = exact[0]!.id;
          counts.peopleLinked++;
        } else {
          const [p] = await tx
            .insert(person)
            .values({ communityId, firstName: first, lastName: last, gender, status: 'not_attending' })
            .returning();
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
        await tx
          .insert(note)
          .values({
            communityId,
            personId: pid,
            authorId: null,
            body: desc,
            visibility: 'leaders',
            createdAt: toDate(pick(r, COLS.updated)) ?? new Date(),
          });
        idMap.notes[String(r.id)] = true;
        counts.notes++;
      }
    }

    /* 5. sessions and connections */
    const sessionOf = new Map<string, string>();
    for (const s of rows(firstTable('sessions', 'meetings'))) {
      const oldId = String(s.id);
      const closedAt = toDate(pick(s, COLS.closed));
      const isOpen = String(s.status ?? '').toLowerCase() === 'open' || (s.status === undefined && !closedAt && !s.closed);
      const startedAt = toDate(pick(s, ['started_at', 'created_at'])) ?? new Date();
      let id = idMap.sessions[oldId];
      const vals = {
        name: String(s.name ?? 'Session'),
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
      const a = personOf.get(String(pick(c, COLS.a)));
      const b = personOf.get(String(pick(c, COLS.b)));
      if (!a || !b || a === b) continue;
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
        .values({ communityId, sessionId: sid, aId: x, bId: y, kind })
        .onConflictDoNothing()
        .returning({ id: connection.id });
      if (res.length) {
        counts.connections++;
        perSession[sid] = (perSession[sid] ?? 0) + 1;
      }
    }

    /* 6. action items: open ones go to a CSV for the Agenda tool, not to notes */
    for (const a of rows(firstTable('action_items', 'actions'))) {
      const done = pick(a, COLS.done);
      if (done === 1 || done === true || done === '1' || String(a.status ?? '').toLowerCase() === 'done') continue;
      const pid = personOf.get(String(pick(a, COLS.personRef)));
      actionItems.push({
        old_id: a.id,
        person_id: pid ?? '',
        person_name: pid
          ? (() => {
              const p = directory.find((x) => x.id === pid);
              return p ? `${p.firstName} ${p.lastName}`.trim() : '';
            })()
          : '',
        text: pick(a, COLS.text) ?? '',
        created_at: toDate(pick(a, COLS.created))?.toISOString() ?? '',
      });
      counts.actionItems++;
    }
    if (!apply) throw new DryRun();
  });
} catch (e) {
  if (!(e instanceof DryRun)) {
    console.error(e);
    process.exit(1);
  }
}

writeFileSync(join(outDir, 'mm-import-review.csv'), toCsv(review, ['old_id', 'name', 'reason', 'candidates']));
writeFileSync(join(outDir, 'mm-import-action-items.csv'), toCsv(actionItems, ['old_id', 'person_id', 'person_name', 'text', 'created_at']));
if (apply) writeFileSync(mapFile, JSON.stringify(idMap, null, 1));
console.log(apply ? 'APPLIED.' : 'DRY RUN (nothing written to the database).', JSON.stringify(counts, null, 1));
console.log('Connections per session:', JSON.stringify(Object.values(perSession)));
console.log(
  `Files in ${outDir}: mm-import-review.csv (${review.length} rows), mm-import-action-items.csv (${actionItems.length} rows)${apply ? ', mm-import-map.json' : ''}`,
);
void norm;
await pool.end();
