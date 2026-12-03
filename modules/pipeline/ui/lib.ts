import { personRef, ref } from '@hct/contracts';

type Archivable = { id: string; archivedAt: Date | string | null };

/** Props for the followups slot in the focus sheet: only for columns that offer a Square, and about the focus's own person. */
export function detailFollowupProps(f: { id: string; label: string; offersSquare: boolean; person: { id: string } }) {
  if (!f.offersSquare) return null;
  return { person: personRef(f.person.id), focus: ref('pipeline.focus', f.id), label: f.label, mode: 'detail' as const };
}

/**
 * Levels and columns to draw: every non-archived one, plus archived ones that still hold an active role
 * or a live focus (so nothing recorded is hidden).
 */
export function visibleStructure<L extends Archivable, C extends Archivable>(
  tpl: { levels: L[]; columns: C[]; options: { id: string; levelId: string; columnId: string }[] },
  usedOptionIds: Set<string>,
) {
  const used = tpl.options.filter((o) => usedOptionIds.has(o.id));
  return {
    levels: tpl.levels.filter((l) => !l.archivedAt || used.some((o) => o.levelId === l.id)),
    columns: tpl.columns.filter((c) => !c.archivedAt || used.some((o) => o.columnId === c.id)),
  };
}
