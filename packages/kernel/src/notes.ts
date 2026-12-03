import type { Db, Note, NotesService } from '@hct/kernel-sdk';
import { and, desc, eq, note } from '@hct/kernel-sdk/db';

export function createNotes(
  db: Db,
  communityId: string,
  viewer: { personId: string } | null,
  isLeader: () => Promise<boolean>,
): NotesService {
  const map = (r: typeof note.$inferSelect): Note => ({
    id: r.id,
    personId: r.personId,
    authorId: r.authorId,
    body: r.body,
    visibility: r.visibility,
    source: r.source,
    createdAt: r.createdAt,
  });
  const need = () => {
    if (!viewer) throw new Error('Notes need a signed-in user');
    return viewer;
  };
  return {
    async add(input) {
      const v = need();
      const [r] = await db
        .insert(note)
        .values({
          communityId,
          personId: input.personId,
          authorId: v.personId,
          body: input.body,
          visibility: input.visibility ?? 'private',
          source: input.source ?? null,
        })
        .returning();
      return map(r!);
    },
    async listFor(personId) {
      const v = need();
      const leader = await isLeader();
      const rows = await db
        .select()
        .from(note)
        .where(and(eq(note.communityId, communityId), eq(note.personId, personId)))
        .orderBy(desc(note.createdAt));
      return rows
        .filter((r) => r.authorId === v.personId || r.visibility === 'community' || (r.visibility === 'leaders' && leader))
        .map(map);
    },
    async update(id, patch) {
      const v = need();
      const [r] = await db
        .update(note)
        .set(patch)
        .where(and(eq(note.id, id), eq(note.authorId, v.personId), eq(note.communityId, communityId)))
        .returning();
      if (!r) throw new Error('Note not found or not yours');
      return map(r);
    },
    async remove(id) {
      const v = need();
      await db.delete(note).where(and(eq(note.id, id), eq(note.authorId, v.personId), eq(note.communityId, communityId)));
    },
  };
}
