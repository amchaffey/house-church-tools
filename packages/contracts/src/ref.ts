import { z } from 'zod';

/**
 * A pointer to a record owned by some module, e.g. { type: 'pipeline.vehicle', id }.
 * Modules never foreign-key to each other: they store Refs and resolve them with `refs.resolve`.
 */
export const Ref = z.object({ type: z.string().min(1), id: z.string().min(1) });
export type Ref = z.infer<typeof Ref>;

export const ref = (type: string, id: string): Ref => ({ type, id });
export const personRef = (id: string): Ref => ({ type: 'core.person', id });
export const meetingRef = (id: string): Ref => ({ type: 'core.meeting', id });
export const refKey = (r: Ref) => `${r.type}:${r.id}`;

/** Result of resolving a Ref to something displayable. */
export const ResolvedRef = z.object({
  ref: Ref,
  label: z.string(),
  href: z.string().optional(),
  deleted: z.boolean().optional(),
});
export type ResolvedRef = z.infer<typeof ResolvedRef>;
