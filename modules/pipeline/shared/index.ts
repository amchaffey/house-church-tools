import { z } from 'zod';

export const PipelineSettings = z.object({});
export type PipelineSettings = z.infer<typeof PipelineSettings>;

const ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz';
const idx = (c: string | undefined) => (c === undefined ? 0 : ALPHA.indexOf(c));

/**
 * Fractional index: a string strictly between `a` and `b` (null = open end). Strings compare with plain
 * `<`, so a list sorted by position stays sorted after inserting between two neighbours.
 */
export function between(a: string | null, b: string | null): string {
  if (a !== null && b !== null && a >= b) throw new Error('between: a must sort before b');
  let out = '';
  let bounded = b !== null;
  for (let i = 0; ; i++) {
    const da = idx(a?.[i]);
    const db = bounded ? idx(b?.[i]) : ALPHA.length;
    if (da + 1 < db) {
      out += ALPHA[(da + db) >> 1];
      return out;
    }
    out += ALPHA[da];
    if (bounded && da < db) bounded = false;
  }
}

/** Evenly spread starting positions for a seed list. */
export const seedPosition = (i: number) => i.toString(36).padStart(2, '0');

const id = z.string().uuid();
const label = z.string().trim().min(1).max(120);

export const PersonInput = z.object({ personId: id });
export const RoleSetInput = z.object({ personId: id, optionId: id, active: z.boolean() });
export const FocusAddInput = z.object({ personId: id, optionId: id });
export const FocusIdInput = z.object({ focusId: id });
export const FocusNoteInput = z.object({ focusId: id, body: z.string().trim().min(1).max(4000), milestone: z.boolean().default(false) });

export const MoveInput = z.object({ id, direction: z.enum(['up', 'down']) });
export const LevelAdd = z.object({ name: label });
export const LevelRename = z.object({ id, name: label });
export const ColumnAdd = z.object({ name: label, kind: z.enum(['role', 'growth']).default('growth') });
export const ColumnUpdate = z.object({
  id,
  name: label.optional(),
  kind: z.enum(['role', 'growth']).optional(),
  offersSquare: z.boolean().optional(),
});
export const OptionAdd = z.object({ levelId: id, columnId: id, label, help: z.string().trim().max(500).optional() });
export const OptionUpdate = z.object({ id, label: label.optional(), help: z.string().trim().max(500).nullable().optional() });
export const ArchiveInput = z.object({ id, archived: z.boolean().default(true) });
