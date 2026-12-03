import { z } from 'zod';
import { Ref } from './ref.ts';

/** One row inside a profile section. */
export const SectionItem = z.object({
  label: z.string(),
  text: z.string(),
  href: z.string().optional(),
  ref: Ref.optional(),
  at: z.date().optional(),
});
export type SectionItem = z.infer<typeof SectionItem>;

/**
 * A card on a person's profile contributed by a module via `profile.summary`.
 * `sensitive: true` sections show a lock and NEVER leave the app (no email, no export).
 */
export const Section = z.object({
  module: z.string(),
  title: z.string(),
  items: z.array(SectionItem),
  sensitive: z.boolean(),
});
export type Section = z.infer<typeof Section>;
