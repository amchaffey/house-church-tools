/**
 * Import the HC Meal Sign-up sheet: themes with item templates, and the allergy tab.
 *
 *   bun run modules/meals/scripts/import-sheet.ts --themes ideas.csv --allergies allergies.csv [--dry]
 *
 * themes.csv   header: theme,item,tags       one row per item; tags like "GF/DF" (optional). Theme repeats on each row.
 * allergies.csv header: name,allergies,note  name is "First Last"; allergies separated by "/" or ";" (note optional).
 *
 * Runs against DATABASE_URL for the first house church. Safe to re-run: existing themes (same name) are replaced
 * item by item; allergy rows are upserted. People that cannot be matched by name are listed, not guessed.
 */
import { readFileSync } from 'node:fs';
import { community, person } from '@hct/kernel-sdk/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as t from '../server/schema.ts';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

const rowsOf = (file: string) => {
  const [head, ...rest] = parseCsv(readFileSync(file, 'utf8'));
  const cols = (head ?? []).map((h) => h.toLowerCase());
  return rest.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? ''])));
};
const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const themesFile = arg('themes');
  const allergiesFile = arg('allergies');
  const dry = process.argv.includes('--dry');
  if (!themesFile && !allergiesFile) throw new Error('Pass --themes and/or --allergies');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);
  const [c] = await db.select().from(community).limit(1);
  if (!c) throw new Error('No house church found');
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.community_id', ${c.id}, true)`);
    if (themesFile) {
      const byTheme = new Map<string, { label: string; tags: string[] }[]>();
      for (const r of rowsOf(themesFile)) {
        if (!r.theme) continue;
        const list = byTheme.get(r.theme) ?? [];
        if (r.item)
          list.push({
            label: r.item,
            tags: (r.tags ?? '')
              .split(/[/;]/)
              .map((x) => x.trim())
              .filter(Boolean),
          });
        byTheme.set(r.theme, list);
      }
      for (const [name, items] of byTheme) {
        let [th] = await tx
          .select()
          .from(t.theme)
          .where(and(eq(t.theme.communityId, c.id), eq(t.theme.name, name), isNull(t.theme.archivedAt)));
        if (!th) [th] = await tx.insert(t.theme).values({ communityId: c.id, name }).returning();
        if (!th) continue;
        await tx.delete(t.themeItem).where(eq(t.themeItem.themeId, th.id));
        for (const [position, i] of items.entries())
          await tx.insert(t.themeItem).values({ communityId: c.id, themeId: th.id, label: i.label, tags: i.tags, position });
      }
      console.log(`themes: ${byTheme.size}`);
    }
    if (allergiesFile) {
      const people = await tx
        .select()
        .from(person)
        .where(and(eq(person.communityId, c.id), isNull(person.archivedAt)));
      const unmatched: string[] = [];
      let n = 0;
      for (const r of rowsOf(allergiesFile)) {
        const [first, ...last] = (r.name ?? '').split(/\s+/);
        const hits = people.filter(
          (p) => p.firstName.toLowerCase() === first?.toLowerCase() && p.lastName.toLowerCase() === last.join(' ').toLowerCase(),
        );
        if (hits.length !== 1 || !hits[0]) {
          unmatched.push(r.name ?? '');
          continue;
        }
        const allergies = (r.allergies ?? '')
          .split(/[/;]/)
          .map((x) => x.trim())
          .filter(Boolean);
        await tx
          .insert(t.dietary)
          .values({ personId: hits[0].id, communityId: c.id, allergies, note: r.note || null })
          .onConflictDoUpdate({ target: [t.dietary.communityId, t.dietary.personId], set: { allergies, note: r.note || null } });
        n++;
      }
      console.log(`allergies: ${n} saved; not matched: ${unmatched.join(', ') || 'none'}`);
    }
    if (dry) throw new Error('Dry run: rolled back');
  });
  await pool.end();
}

if (import.meta.main)
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
