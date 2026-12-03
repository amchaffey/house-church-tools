/** Pure helpers for the one-time import from the old Ministry Map SQLite file. */

export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The old app has one `name` field: split on the last space. */
export function splitName(full: string): { first: string; last: string } {
  const t = full.trim().replace(/\s+/g, ' ');
  const i = t.lastIndexOf(' ');
  return i < 0 ? { first: t, last: '' } : { first: t.slice(0, i), last: t.slice(i + 1) };
}

export const fullKey = (first: string, last: string) => norm(`${first} ${last}`);

export function mapGender(v: unknown): string | null {
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (s === 'guys' || s === 'guy' || s === 'male' || s === 'm') return 'male';
  if (s === 'ladies' || s === 'lady' || s === 'female' || s === 'f') return 'female';
  return null;
}

/** Old tier text -> new tier name. */
export function mapTier(v: unknown): string | null {
  const s = norm(String(v ?? '')).replace(/ /g, '');
  const table: Record<string, string> = {
    dgroup: 'D-Group',
    invest: 'Invest',
    involve: 'Involve',
    invite: 'Invite',
    intercede: 'Intercede',
  };
  return table[s] ?? null;
}

/** First present value among candidate column names. */
export function pick<T = unknown>(row: Record<string, unknown>, names: string[]): T | undefined {
  for (const n of names) if (row[n] !== undefined && row[n] !== null) return row[n] as T;
  return undefined;
}

export const toDate = (v: unknown): Date | null => {
  if (v === undefined || v === null || v === '') return null;
  const d =
    typeof v === 'number'
      ? new Date(v < 1e12 ? v * 1000 : v)
      : new Date(String(v).includes('T') || /^\d+$/.test(String(v)) ? String(v) : `${String(v).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const monthKeyOf = (monthKey: unknown, created: unknown): string => {
  const m = String(monthKey ?? '').match(/^(\d{4})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}`;
  const d = toDate(created);
  return d ? `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` : 'unknown';
};

export const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: Record<string, unknown>[], cols: string[]) =>
  `${[cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n')}\n`;

/** Same first name prefix (3+ letters) and same last name: a fuzzy hit to review, never auto-linked. */
export const fuzzyMatch = (a: { first: string; last: string }, b: { first: string; last: string }) =>
  norm(a.last) === norm(b.last) &&
  norm(a.last) !== '' &&
  norm(a.first).slice(0, 3) === norm(b.first).slice(0, 3) &&
  norm(a.first).length >= 3;
