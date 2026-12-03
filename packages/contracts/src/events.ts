import { z } from 'zod';
import { Ref } from './ref.ts';

/** Every event, as delivered to `on` handlers. Delivery is at-least-once: handlers must be idempotent. */
export const EventEnvelope = z.object({
  id: z.string(),
  type: z.string(),
  communityId: z.string(),
  occurredAt: z.date(),
  actor: Ref.nullable(),
  payload: z.unknown(),
});
export type EventEnvelope<P = unknown> = Omit<z.infer<typeof EventEnvelope>, 'payload'> & { payload: P };

/**
 * Typed payloads, one per event type. The first release needs none: add an entry with the first listener,
 * e.g.  'square.launched': z.object({ disciple: Ref, skill: z.string() })
 */
export const eventContracts = {
  /** Square emits when a track is launched (D4 advanced); Pipeline adds a milestone note to the linked focus. */
  'square.launched': z.object({
    track: Ref,
    maker: Ref,
    disciple: Ref,
    skill: Ref.nullable(),
    skillLabel: z.string(),
  }),
  /** Something shown on a meeting changed (assignments published, theme chosen, meeting edited). Calendar rebuilds on it. */
  'meeting.changed': z.object({ meetingIds: z.array(z.string()), reason: z.string() }),
} satisfies Record<string, z.ZodType>;

export type EventName = keyof typeof eventContracts;
export type EventPayload<N extends EventName> = z.infer<(typeof eventContracts)[N]>;
