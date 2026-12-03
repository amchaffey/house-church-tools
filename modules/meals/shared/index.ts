import { z } from 'zod';

export const CommunionItem = z.object({ key: z.string(), label: z.string(), defaultPersonId: z.string().nullable().default(null) });
export type CommunionItem = z.infer<typeof CommunionItem>;

export const MealsSettings = z.object({
  communion: z.array(CommunionItem).default([
    { key: 'bread', label: 'Bread', defaultPersonId: null },
    { key: 'juice', label: 'Juice', defaultPersonId: null },
    { key: 'cups', label: 'Cups', defaultPersonId: null },
  ]),
  /** Meeting kinds that have a meal (and so an RSVP and a meal page). */
  mealKinds: z.array(z.string()).default(['regular', 'prayer', 'game', 'no_childcare']),
  communionKinds: z.array(z.string()).default(['regular', 'prayer', 'no_childcare']),
  /** 0 = Sunday ... 6 = Saturday */
  rsvpDay: z.number().int().min(0).max(6).default(1),
  rsvpHour: z.number().int().min(0).max(23).default(9),
  reminderDay: z.number().int().min(0).max(6).default(4),
  reminderHour: z.number().int().min(0).max(23).default(9),
});
export type MealsSettings = z.infer<typeof MealsSettings>;

export const Counts = z.object({
  adults: z.number().int().min(0).max(30),
  kids3Up: z.number().int().min(0).max(30),
  kidsUnder3: z.number().int().min(0).max(30),
  guests: z.number().int().min(0).max(30),
});
export type Counts = z.infer<typeof Counts>;

export const RsvpInput = Counts.extend({ answer: z.enum(['yes', 'no']) });
export const ThemeInput = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(80),
  items: z.array(z.object({ label: z.string().min(1).max(80), tags: z.array(z.string()) })),
});
export const ALLERGY_TAGS = ['Gluten', 'Dairy', 'Nuts', 'Peanuts', 'Eggs', 'Soy', 'Shellfish', 'Fish', 'Vegetarian', 'Vegan'];

/** Local calendar date (y, m, d) of an instant in a time zone. */
export function localYmd(d: Date, tz = 'UTC') {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

/** Whole years of age on the meeting's local date in the community time zone. Kids under 3 are not counted for food. */
export const ageOn = (birthday: string, on: Date, tz = 'UTC'): number => {
  const [y, m, d] = birthday.split('-').map(Number) as [number, number, number];
  const l = localYmd(on, tz);
  return l.y - y - (l.m * 100 + l.d < m * 100 + d ? 1 : 0);
};
