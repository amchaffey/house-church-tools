/**
 * One-time import of Ministry Map's old action items into Agenda as open action items.
 *
 *   bun run modules/agenda/scripts/import-ministry-map-actions.ts items.csv [communityId]
 *
 * CSV columns (header row required, any order, case-insensitive): "person name", "text", "created date".
 * People are matched by full name in the house church; unmatched names are listed and the item is still
 * created (with the name in its notes, no owner) so nothing is lost. Safe to re-run: items with the same
 * title and import marker are skipped.
 */
import { readFileSync } from 'node:fs';
import { community, person, uuidv7 } from '@hct/kernel-sdk/db';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { item, itemPerson } from '../server/schema.ts';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

export interface ActionRow {
  name: string;
  text: string;
  created: Date | null;
}
export function readActions(csv: string): ActionRow[] {
  const [head, ...rest] = parseCsv(csv);
  if (!head) return [];
  const col = (k: string) => head.findIndex((h) => h.trim().toLowerCase().includes(k));
  const [n, t, d] = [col('name'), col('text'), col('date')];
  if (n < 0 || t < 0) throw new Error('CSV needs "person name" and "text" columns');
  return rest
    .map((r) => ({
      name: (r[n] ?? '').trim(),
      text: (r[t] ?? '').trim(),
      created: d >= 0 && r[d] && !Number.isNaN(Date.parse(r[d] as string)) ? new Date(r[d] as string) : null,
    }))
    .filter((r) => r.text);
}

if (import.meta.main) {
  const [file, communityArg] = process.argv.slice(2);
  if (!file) throw new Error('Usage: import-ministry-map-actions.ts items.csv [communityId]');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);
  const actions = readActions(readFileSync(file, 'utf8'));
  const [c] = communityArg
    ? await db.select().from(community).where(eq(community.id, communityArg))
    : await db.select().from(community).limit(1);
  if (!c) throw new Error('House church not found');
  const unmatched = new Set<string>();
  let made = 0;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.community_id', ${c.id}, true)`);
    const people = await tx.select().from(person).where(eq(person.communityId, c.id));
    for (const a of actions) {
      const marker = 'Imported from Ministry Map';
      const dup = await tx
        .select({ id: item.id })
        .from(item)
        .where(and(eq(item.communityId, c.id), eq(item.title, a.text), eq(item.notes, `${marker}: ${a.name}`)));
      if (dup.length) continue;
      const p = people.find((x) => `${x.firstName} ${x.lastName}`.toLowerCase() === a.name.toLowerCase());
      if (!p) unmatched.add(a.name);
      const id = uuidv7();
      await tx.insert(item).values({
        id,
        communityId: c.id,
        kind: 'action',
        title: a.text,
        notes: `${marker}: ${a.name}`,
        createdAt: a.created ?? new Date(),
      });
      if (p) await tx.insert(itemPerson).values({ communityId: c.id, itemId: id, personId: p.id, role: 'owner' });
      made++;
    }
  });
  console.log(`Imported ${made} open action items.${unmatched.size ? ` No match for: ${[...unmatched].join(', ')}` : ''}`);
  await pool.end();
}
