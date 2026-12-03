/** Pure planning for Publish and for meeting edits, so they can be tested without a database. */

export interface PubCell {
  id: string;
  meetingId: string;
  slot: number;
  assigneeId: string | null;
  note: string | null;
  locked: boolean;
}

export interface PublishPlan {
  /** published rows whose assignee is unchanged: update note/lock in place (same id, no email) */
  updates: { id: string; note: string | null; locked: boolean }[];
  /** published rows to delete (cleared, or replaced by a different assignee) */
  deletes: PubCell[];
  /** new published rows */
  inserts: { meetingId: string; slot: number; assigneeId: string; note: string | null; locked: boolean }[];
  draftIds: string[];
}

export function planPublish(published: PubCell[], drafts: PubCell[]): PublishPlan {
  const plan: PublishPlan = { updates: [], deletes: [], inserts: [], draftIds: drafts.map((d) => d.id) };
  for (const d of drafts) {
    const pub = published.find((p) => p.meetingId === d.meetingId && p.slot === d.slot);
    if (pub && pub.assigneeId === d.assigneeId && d.assigneeId) {
      plan.updates.push({ id: pub.id, note: d.note, locked: d.locked });
      continue;
    }
    if (pub) plan.deletes.push(pub);
    if (d.assigneeId) plan.inserts.push({ meetingId: d.meetingId, slot: d.slot, assigneeId: d.assigneeId, note: d.note, locked: d.locked });
  }
  return plan;
}

/** Who is told what: new assignments, and people removed from a slot (not counting someone who still has the meeting). */
export function whoToEmail(plan: PublishPlan) {
  const added = plan.inserts.map((i) => ({ assigneeId: i.assigneeId, meetingId: i.meetingId }));
  const removed = plan.deletes
    .filter((d) => d.assigneeId && !plan.inserts.some((i) => i.meetingId === d.meetingId && i.assigneeId === d.assigneeId))
    .map((d) => ({ assigneeId: d.assigneeId as string, meetingId: d.meetingId }));
  return { added, removed };
}

export interface MeetingEditFields {
  title: string | null;
  location: string | null;
  note: string | null;
  kind: string;
  startsAt: Date;
  endsAt: Date;
  cancelled: boolean;
}

/** A schedule coordinator may only change the Needs box of a schedule they coordinate; everything else needs type.admin. */
export function meetingEditProblem(
  who: { admin: boolean; managedKeys: Set<string> },
  before: MeetingEditFields,
  input: MeetingEditFields & { needs: { scheduleKey: string }[] },
): string | null {
  if (!who.admin) {
    const same =
      (input.title ?? null) === (before.title ?? null) &&
      (input.location ?? null) === (before.location ?? null) &&
      (input.note ?? null) === (before.note ?? null) &&
      input.kind === before.kind &&
      input.startsAt.getTime() === before.startsAt.getTime() &&
      input.endsAt.getTime() === before.endsAt.getTime() &&
      input.cancelled === before.cancelled;
    if (!same) return 'Only a schedule admin can change the meeting itself';
    if (input.needs.some((n) => !who.managedKeys.has(n.scheduleKey))) return 'You can only change Needs for schedules you coordinate';
  }
  return null;
}
