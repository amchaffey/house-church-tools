/** Pure scheduling and rotation logic (unit tested). No database, no kernel. */

const pad = (n: number) => String(n).padStart(2, '0');

function partsIn(date: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(date)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year!, m: o.month!, d: o.day!, h: o.hour!, mi: o.minute!, s: o.second! };
}

/** The wall-clock time y-m-d h:mi in `timeZone`, as a UTC instant. */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, timeZone: string): Date {
  let utc = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 3; i++) {
    const p = partsIn(new Date(utc), timeZone);
    const asIfUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    const diff = Date.UTC(y, m - 1, d, h, mi) - asIfUtc;
    if (diff === 0) break;
    utc += diff;
  }
  return new Date(utc);
}

/** Today's date (YYYY-MM-DD) in the time zone. */
export function todayIn(timeZone: string, now: Date): string {
  const p = partsIn(now, timeZone);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

export interface ScheduleInput {
  /** bit 0 = Sunday ... bit 6 = Saturday */
  weekdays: number;
  /** HH:MM, community time zone */
  sendTime: string;
  timeZone: string;
}

/** The first send time strictly after `after`, or null when no weekday is selected. */
export function nextSendAt(s: ScheduleInput, after: Date): Date | null {
  if ((s.weekdays & 0b1111111) === 0) return null;
  const [hh, mm] = s.sendTime.split(':').map(Number) as [number, number];
  const start = partsIn(after, s.timeZone);
  // walk calendar days in the community zone (UTC arithmetic on the local date is safe: no time-of-day involved)
  for (let i = 0; i < 9; i++) {
    const day = new Date(Date.UTC(start.y, start.m - 1, start.d + i));
    if (!(s.weekdays & (1 << day.getUTCDay()))) continue;
    const at = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hh, mm, s.timeZone);
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
}

export interface RotationEntry {
  personId: string;
  lastEmailedAt: Date | null;
  /** asked_on of the newest open request (YYYY-MM-DD), null when none */
  newestOpenAskedOn: string | null;
}

/**
 * Least recently emailed first (never emailed first); ties go to the newest open request
 * (people with no open request last); then person id for a stable order. `perEmail` null = everyone.
 */
export function rotate(entries: RotationEntry[], perEmail: number | null): RotationEntry[] {
  const sorted = [...entries].sort((a, b) => {
    const ta = a.lastEmailedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    const tb = b.lastEmailedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    if (ta !== tb) return ta < tb ? -1 : 1;
    const na = a.newestOpenAskedOn ?? '';
    const nb = b.newestOpenAskedOn ?? '';
    if (na !== nb) return na > nb ? -1 : 1;
    return a.personId < b.personId ? -1 : 1;
  });
  return perEmail == null ? sorted : sorted.slice(0, perEmail);
}

/**
 * Who is in each of the next `count` emails, simulating rotation (each email's people count as emailed
 * at that send time). Used by the settings preview.
 */
export function previewBatches(entries: RotationEntry[], perEmail: number | null, sendTimes: Date[]): { at: Date; people: string[] }[] {
  let state = entries.map((e) => ({ ...e }));
  return sendTimes.map((at) => {
    const batch = rotate(state, perEmail);
    const ids = new Set(batch.map((b) => b.personId));
    state = state.map((e) => (ids.has(e.personId) ? { ...e, lastEmailedAt: at } : e));
    return { at, people: batch.map((b) => b.personId) };
  });
}

/** "today", "3 days ago", "3 weeks ago", "2 months ago", "1 year ago" for a YYYY-MM-DD date. */
export function askedAgo(askedOn: string, today: string): string {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${askedOn}T00:00:00Z`)) / 86_400_000);
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'} ago`;
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return plural(days, 'day');
  if (days < 60) return plural(Math.floor(days / 7), 'week');
  if (days < 365) return plural(Math.floor(days / 30), 'month');
  return plural(Math.floor(days / 365), 'year');
}

const plural = (last: string) => (/(s|x|z|ch|sh)$/i.test(last) ? `${last}es` : `${last}s`);

export interface SubjectPerson {
  firstName: string;
  lastName: string;
  householdId: string | null;
}

/** "Pray for Sarah, Mark and the Lees": two or more people from one household become "the Lees". */
export function subjectLine(people: SubjectPerson[]): string {
  const byHousehold = new Map<string, SubjectPerson[]>();
  for (const p of people) if (p.householdId) byHousehold.set(p.householdId, [...(byHousehold.get(p.householdId) ?? []), p]);
  const done = new Set<string>();
  const names: string[] = [];
  for (const p of people) {
    const group = p.householdId ? byHousehold.get(p.householdId) : undefined;
    if (group && group.length > 1) {
      if (done.has(p.householdId!)) continue;
      done.add(p.householdId!);
      names.push(`the ${plural(p.lastName)}`);
    } else names.push(p.firstName);
  }
  const joined = names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `Pray for ${joined}`;
}
