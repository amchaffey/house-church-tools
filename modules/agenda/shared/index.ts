import { z } from 'zod';

export const MEETING_STATUSES = ['scheduled', 'published', 'in_progress', 'closed', 'cancelled'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const STEPS = ['open_prayer', 'schedule', 'outbox_review', 'mapping', 'topic', 'confirm', 'close_prayer'] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABELS: Record<Step, string> = {
  open_prayer: 'Opening prayer',
  schedule: 'Schedule next meeting',
  outbox_review: 'Review previous outbox',
  mapping: 'Ministry Mapping',
  topic: 'Discussion topics',
  confirm: 'Confirm new outbox',
  close_prayer: 'Closing prayer',
};
/** Default minutes per step (used for the estimate on Finalize and the timer). */
export const STEP_MINUTES: Record<Step, number> = {
  open_prayer: 5,
  schedule: 5,
  outbox_review: 15,
  mapping: 20,
  topic: 0,
  confirm: 10,
  close_prayer: 5,
};

export const ITEM_KINDS = ['action', 'communication', 'deferred'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ITEM_KIND_LABELS: Record<ItemKind, string> = { action: 'Action', communication: 'Communication', deferred: 'Deferred' };
export const ITEM_STATUSES = ['open', 'done', 'dropped'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const AgendaSettings = z.object({
  defaultTitle: z.string().default('Leaders meeting'),
  defaultPlace: z.string().default(''),
  picksOffsetDays: z.number().int().min(0).max(60).default(8),
  finalizeOffsetDays: z.number().int().min(0).max(60).default(7),
  digestLimitDays: z.number().int().min(1).max(30).default(7),
});
export type AgendaSettings = z.infer<typeof AgendaSettings>;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const DayString = day;

export const Invitee = z.object({ kind: z.enum(['group', 'person']), id: z.string() });
export type Invitee = z.infer<typeof Invitee>;

export const ScheduleInput = z.object({
  title: z.string().trim().min(1).max(120),
  startsAt: z.date(),
  place: z.string().trim().max(200).default(''),
  invitees: z.array(Invitee).default([]),
  picksDueOn: day,
  finalizeDueOn: day,
  houseChurchMeetingRef: z.string().nullish(),
  /** When scheduling the next meeting during a meeting: its id (copies invites and links previous). */
  fromMeetingId: z.string().nullish(),
});
export type ScheduleInput = z.infer<typeof ScheduleInput>;

export const TopicInput = z.object({
  meetingId: z.string(),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().max(4000).default(''),
  kind: z.enum(['topic', 'highlight']).default('topic'),
  leadersOnly: z.boolean().default(false),
});

export const PersonRole = z.enum(['owner', 'communicator', 'receiver']);
export const ItemPeople = z.array(
  z.object({ kind: z.enum(['person', 'group']), id: z.string(), role: PersonRole.default('owner') }),
);
export const ItemInput = z.object({
  kind: z.enum(ITEM_KINDS),
  title: z.string().trim().min(1).max(300),
  notes: z.string().trim().max(4000).default(''),
  dueOn: day.nullish(),
  revisitOn: day.nullish(),
  receiverText: z.string().trim().max(200).nullish(),
  people: ItemPeople.default([]),
  meetingId: z.string().nullish(),
  topicId: z.string().nullish(),
  noteId: z.string().nullish(),
  leadersOnly: z.boolean().default(false),
});
export type ItemInput = z.infer<typeof ItemInput>;
