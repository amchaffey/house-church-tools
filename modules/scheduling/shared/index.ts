import { z } from 'zod';
import { ConstraintSpec } from './constraints.ts';

export * from './constraints.ts';

export const SchedulingSettings = z.object({
  /** meetings shown on a board by default */
  defaultRangeMeetings: z.number().int().min(1).max(52).default(13),
});
export type SchedulingSettings = z.infer<typeof SchedulingSettings>;

export const Range = z.object({ scheduleKey: z.string(), from: z.date(), to: z.date() });
export type Range = z.infer<typeof Range>;

export const TypeInput = z.object({
  name: z.string().min(1).max(60),
  assigneeKind: z.enum(['person', 'household']),
  slots: z.number().int().min(1).max(10),
  constraints: z.array(ConstraintSpec),
  skipKinds: z.array(z.string()),
  setsLocation: z.boolean(),
  hasTopic: z.boolean(),
  hue: z.string(),
  fragmentLabel: z.string().min(1).max(20),
  fragmentOrder: z.number().int().min(0).max(999),
});
export type TypeInput = z.infer<typeof TypeInput>;

/** Child = 12 and under on the meeting date. */
export const CHILD_MAX_AGE = 12;
/** Whole years of age on the meeting's local date in the community time zone. */
export const ageOn = (birthday: string, on: Date, tz = 'UTC'): number => {
  const [y, m, d] = birthday.split('-').map(Number) as [number, number, number];
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(on)
      .map((x) => [x.type, x.value]),
  );
  return Number(p.year) - y - (Number(p.month) * 100 + Number(p.day) < m * 100 + d ? 1 : 0);
};
