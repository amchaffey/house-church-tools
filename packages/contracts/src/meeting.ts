import { z } from 'zod';

export const MeetingStatus = z.enum(['planned', 'cancelled']);

/** The meeting as seen by modules (slots, capabilities). */
export const MeetingSummary = z.object({
  id: z.string(),
  communityId: z.string(),
  startsAt: z.date(),
  endsAt: z.date(),
  status: MeetingStatus,
  kind: z.string(),
  title: z.string().nullable(),
  location: z.string().nullable(),
  note: z.string().nullable(),
});
export type MeetingSummary = z.infer<typeof MeetingSummary>;
