import { z } from 'zod';
import { MeetingSummary } from './meeting.ts';
import { Ref } from './ref.ts';

/**
 * Slot contracts: the props a host passes to `<Slot name=... props=... />`.
 * Modules contribute a component per slot in `defineModuleUi({ slots })`.
 * To add a slot, append an entry here.
 */
export const slotContracts = {
  /** Controls inside the dashboard's next-meeting card and the meeting page (Meals puts RSVP here). */
  'meeting.actions': z.object({ meeting: MeetingSummary }),
  /** Actions on a person (profile page, Ministry Map session panel). `source` = where it was triggered. */
  'person.actions': z.object({ person: Ref, source: Ref.optional() }),
  /** Follow-up prompts after a Pipeline focus is added (Square contributes "Track this?"). */
  'pipeline.focus.added.followups': z.object({
    person: Ref,
    focus: Ref,
    label: z.string(),
    mode: z.enum(['added', 'detail']),
  }),
} satisfies Record<string, z.ZodType>;

export type SlotName = keyof typeof slotContracts;
export type SlotProps<N extends SlotName> = z.input<(typeof slotContracts)[N]>;
