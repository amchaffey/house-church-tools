import { z } from 'zod';

export const NOT_ATTENDING = 'not_attending';

const optionalText = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null));

/** Where the person lives in the household model: an existing household, a new one by name, or none. */
export const HouseholdChoice = z.object({
  householdId: z.string().nullish(),
  newName: z.string().trim().min(1).nullish(),
  role: z.enum(['adult', 'child']).default('adult'),
});

export const PersonFields = z.object({
  firstName: z.string().trim().min(1, 'First name is required'),
  lastName: z.string().trim().min(1, 'Last name is required'),
  status: z.string().min(1).optional(),
  email: optionalText,
  phone: optionalText,
  address: optionalText,
  birthday: optionalText,
  gender: optionalText,
  custom: z.record(z.string(), z.unknown()).optional(),
  /** Omit to leave the household alone; `null` removes the person from their household. */
  household: HouseholdChoice.nullish(),
});
export type PersonFields = z.input<typeof PersonFields>;

export const NoteVisibility = z.enum(['private', 'leaders', 'community']);

export const ImportRow = z.object({
  first: z.string().default(''),
  last: z.string().default(''),
  phone: z.string().default(''),
  email: z.string().default(''),
  address: z.string().default(''),
  birthday: z.string().default(''),
});
export type ImportRow = z.infer<typeof ImportRow>;

export interface ImportReport {
  /** People added (or that would be added in a dry run). */
  created: number;
  /** Rows left out, with the reason. `line` counts the data rows from 1. */
  skipped: { line: number; name: string; email: string; reason: string }[];
  /** Emails already in the directory or repeated in the file. */
  duplicates: { line: number; name: string; email: string; reason: string }[];
  warnings: { line: number; name: string; message: string }[];
  /** How many of the people added (or to be added) have an email, so they could get a welcome invite. */
  withEmail: number;
  /** Ids of the people added who have an email. Empty on a dry run. */
  invitable: string[];
}

/**
 * Stand-in year for a birthday given without one (month and day only). A leap year, so Feb 29 works.
 * Birthdays are shown as month and day, and an age from this year is never a child's, so it acts like an unknown age.
 */
export const BIRTHDAY_NO_YEAR = 1604;

/** Accepts 2026-03-14, 3/14/2026 or 3/14 (no year); anything else is not understood (returns undefined). */
export function parseBirthday(raw: string): string | null | undefined {
  const s = raw.trim();
  if (!s) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s);
  const md = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
  let y: number;
  let mo: number;
  let d: number;
  if (iso) {
    y = Number(iso[1]);
    mo = Number(iso[2]);
    d = Number(iso[3]);
  } else if (us) {
    mo = Number(us[1]);
    d = Number(us[2]);
    y = Number(us[3]);
    if (y < 100) y += y > 30 ? 1900 : 2000;
  } else if (md) {
    mo = Number(md[1]);
    d = Number(md[2]);
    y = BIRTHDAY_NO_YEAR;
  } else return undefined;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return undefined;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
