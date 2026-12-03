import { z } from 'zod';

/** Weekday bitmask: bit 0 = Sunday ... bit 6 = Saturday. */
export const ALL_DAYS = 0b1111111;
export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const PrayerSettings = z.object({ defaultPerEmail: z.number().int().min(1).max(20).default(3) });
export type PrayerSettings = z.infer<typeof PrayerSettings>;

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const CreateRequest = z.object({
  personIds: z.array(z.string()).min(1).max(20),
  body: z.string().trim().min(1).max(2000),
  askedOn: IsoDate.optional(),
  source: z.object({ type: z.string(), id: z.string() }).optional(),
});

export const ReminderInput = z.object({
  weekdays: z.number().int().min(0).max(ALL_DAYS),
  sendTime: TimeOfDay,
  /** null = everyone on the list in each email */
  perEmail: z.number().int().min(1).max(20).nullable(),
  paused: z.boolean(),
});
export type ReminderInput = z.infer<typeof ReminderInput>;

export const DEFAULT_REMINDER: ReminderInput = { weekdays: ALL_DAYS, sendTime: '07:30', perEmail: 3, paused: false };
