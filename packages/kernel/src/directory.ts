import type { Db, DirectoryGroup, DirectoryService, FieldDef, Household, PeopleQuery, Person, PersonInput } from '@hct/kernel-sdk';
import { and, asc, eq, ilike, inArray, isNull, ne, or, sql } from '@hct/kernel-sdk/db';
import { fieldDef, group, groupMember, household, householdMember, listItem, person } from '@hct/kernel-sdk/db';

/** Status key for people who no longer come: hidden from default lists and pickers. */
export const NOT_ATTENDING = 'not_attending';

const toPerson = (r: typeof person.$inferSelect): Person => ({
  id: r.id,
  communityId: r.communityId,
  firstName: r.firstName,
  lastName: r.lastName,
  email: r.email,
  phone: r.phone,
  address: r.address,
  birthday: r.birthday,
  gender: r.gender,
  status: r.status,
  custom: r.custom,
  archivedAt: r.archivedAt,
});

export function createDirectory(db: Db, communityId: string): DirectoryService {
  const inCommunity = eq(person.communityId, communityId);

  async function loadHouseholds(where: ReturnType<typeof eq> | undefined): Promise<Household[]> {
    const hs = await db
      .select()
      .from(household)
      .where(and(eq(household.communityId, communityId), where))
      .orderBy(asc(household.name));
    if (!hs.length) return [];
    const ms = await db
      .select()
      .from(householdMember)
      .where(
        inArray(
          householdMember.householdId,
          hs.map((h) => h.id),
        ),
      );
    return hs.map((h) => ({
      id: h.id,
      name: h.name,
      address: h.address,
      members: ms.filter((m) => m.householdId === h.id).map((m) => ({ personId: m.personId, role: m.role })),
    }));
  }
  async function setMembers(householdId: string, members: { personId: string; role: 'adult' | 'child' }[]) {
    await db.delete(householdMember).where(eq(householdMember.householdId, householdId));
    if (members.length) await db.insert(householdMember).values(members.map((m) => ({ householdId, ...m })));
  }

  const svc: DirectoryService = {
    displayName: (p) => `${p.firstName} ${p.lastName}`.trim(),
    async getPerson(id) {
      const [r] = await db
        .select()
        .from(person)
        .where(and(eq(person.id, id), inCommunity));
      return r ? toPerson(r) : null;
    },
    async getPeople(ids) {
      if (!ids.length) return [];
      return (
        await db
          .select()
          .from(person)
          .where(and(inArray(person.id, ids), inCommunity))
      ).map(toPerson);
    },
    async listPeople(q: PeopleQuery = {}) {
      const conds = [inCommunity];
      if (!q.includeArchived) conds.push(isNull(person.archivedAt));
      if (q.status) conds.push(eq(person.status, q.status));
      else if (!q.includeNotAttending) conds.push(ne(person.status, NOT_ATTENDING));
      if (q.search) {
        const s = `%${q.search.replace(/[%_]/g, '')}%`;
        const m = or(
          ilike(person.firstName, s),
          ilike(person.lastName, s),
          ilike(person.email, s),
          ilike(sql`${person.firstName} || ' ' || ${person.lastName}`, s),
        );
        if (m) conds.push(m);
      }
      const rows = await db
        .select()
        .from(person)
        .where(and(...conds))
        .orderBy(asc(person.lastName), asc(person.firstName))
        .limit(q.limit ?? 500)
        .offset(q.offset ?? 0);
      return rows.map(toPerson);
    },
    searchPeople: (q, limit = 20) => svc.listPeople({ search: q, limit }),
    async getHousehold(id) {
      return (await loadHouseholds(eq(household.id, id)))[0] ?? null;
    },
    async householdOfPerson(personId) {
      const [m] = await db.select().from(householdMember).where(eq(householdMember.personId, personId));
      return m ? svc.getHousehold(m.householdId) : null;
    },
    listHouseholds: () => loadHouseholds(undefined),
    async listFieldDefs(): Promise<FieldDef[]> {
      const rows = await db.select().from(fieldDef).where(eq(fieldDef.communityId, communityId)).orderBy(asc(fieldDef.position));
      return rows.map((r) => ({
        id: r.id,
        key: r.key,
        label: r.label,
        type: r.type,
        options: r.options,
        showInDirectory: r.showInDirectory,
        visibleTo: r.visibleTo,
        position: r.position,
      }));
    },
    async listStatuses() {
      const rows = await db
        .select()
        .from(listItem)
        .where(and(eq(listItem.communityId, communityId), eq(listItem.list, 'status'), eq(listItem.archived, false)))
        .orderBy(asc(listItem.position), asc(listItem.label));
      return rows.map((r) => ({ key: r.key, label: r.label }));
    },
    async listGroups(): Promise<DirectoryGroup[]> {
      const gs = await db
        .select()
        .from(group)
        .where(and(eq(group.communityId, communityId), ne(group.kind, 'everyone')))
        .orderBy(asc(group.name));
      if (!gs.length) return [];
      const ms = await db
        .select()
        .from(groupMember)
        .where(
          inArray(
            groupMember.groupId,
            gs.map((g) => g.id),
          ),
        );
      return gs.map((g) => ({
        id: g.id,
        name: g.name,
        kind: g.kind as DirectoryGroup['kind'],
        memberIds: ms.filter((m) => m.groupId === g.id).map((m) => m.personId),
      }));
    },
    async createPerson(input: PersonInput) {
      const [r] = await db
        .insert(person)
        .values({ ...input, communityId, email: input.email?.trim().toLowerCase() || null })
        .returning();
      return toPerson(r!);
    },
    async updatePerson(id, patch) {
      const values = { ...patch, updatedAt: new Date() } as Record<string, unknown>;
      if (patch.email !== undefined) values.email = patch.email?.trim().toLowerCase() || null;
      const [r] = await db
        .update(person)
        .set(values)
        .where(and(eq(person.id, id), inCommunity))
        .returning();
      if (!r) throw new Error('Person not found');
      return toPerson(r);
    },
    async archivePerson(id, archived) {
      await db
        .update(person)
        .set({ archivedAt: archived ? new Date() : null })
        .where(and(eq(person.id, id), inCommunity));
    },
    async createHousehold(input) {
      const [h] = await db
        .insert(household)
        .values({ communityId, name: input.name, address: input.address ?? null })
        .returning();
      if (input.members) await setMembers(h!.id, input.members);
      return (await svc.getHousehold(h!.id))!;
    },
    async updateHousehold(id, patch) {
      const { members, ...rest } = patch;
      if (Object.keys(rest).length)
        await db
          .update(household)
          .set(rest)
          .where(and(eq(household.id, id), eq(household.communityId, communityId)));
      if (members) await setMembers(id, members);
      const h = await svc.getHousehold(id);
      if (!h) throw new Error('Household not found');
      return h;
    },
  };
  return svc;
}
