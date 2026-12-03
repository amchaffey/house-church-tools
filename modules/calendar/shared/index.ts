import { z } from 'zod';

export const FragmentSetting = z.object({ key: z.string(), on: z.boolean().default(true) });

export const CalendarSettings = z.object({
  /** Calendar that house church meetings go to when live. Falls back to the trial calendar. */
  targetCalendarId: z.string().nullable().default(null),
  /** "House Church (trial)": where Test mode writes, and where everything goes until cutover. */
  trialCalendarId: z.string().nullable().default(null),
  weeksAhead: z.number().int().min(1).max(52).default(13),
  fragments: z.array(FragmentSetting).default([
    { key: 'topic', on: true },
    { key: 'host', on: true },
    { key: 'worship', on: true },
    { key: 'meal', on: true },
    { key: 'childcare', on: true },
  ]),
  /** 'always' = every event is titled `title`; 'meeting' = use the meeting's own title when it has one. */
  titleRule: z.enum(['always', 'meeting']).default('always'),
  title: z.string().default('House Church'),
  /** Calendar per provider of calendar.events, by the key prefix (`agenda` for `agenda:meeting:<id>`). */
  providerCalendars: z.record(z.string(), z.string()).default({}),
  /** Test mode invites only these addresses. */
  trialAddresses: z.array(z.string()).default([]),
});
export type CalendarSettings = z.infer<typeof CalendarSettings>;
