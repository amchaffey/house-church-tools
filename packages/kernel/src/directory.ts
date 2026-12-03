import type { Db, DirectoryGroup, DirectoryService, FieldDef, Household, PeopleQuery, Person, PersonInput } from '@hct/kernel-sdk';
import { and, asc, eq, ilike, inArray, isNull, ne, or, sql } from '@hct/kernel-sdk/db';
import {
  authAccount,
  authSession,
  authUser,
  authVerification,
  invite,
  fieldDef,
  group,
  groupMember,
  household,
  householdMember,
  listItem,
  person,
} from '@hct/kernel-sdk/db';
import { ORPCError } from '@orpc/server';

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

export interface DirectoryOptions {
  /** Lower-case emails that only the seeded developer / church admin person may hold (DEVELOPER_EMAIL, CHURCH_ADMIN_EMAIL). */
  reservedEmails?: string[];
}

const normEmail = (e: string | null | undefined) => e?.trim().toLowerCase() || null;

export function createDirectory(db: Db, communityId: string, opts: DirectoryOptions = {}): DirectoryService {
  const reserved = new Set((opts.reservedEmails ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean));
  const refuseReserved = (email: string | null, current?: string | null) => {
    if (email && reserved.has(email) && email !== normEmail(current))
      throw new ORPCError('BAD_REQUEST', { message: 'That email address is reserved' });
  };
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
  /** Replace a household's members inside `tx`. The household must belong to this house church and so must every member. */
  async function setMembers(tx: Db, householdId: string, members: { personId: string; role: 'adult' | 'child' }[]) {
    const unique = [...new Map(members.map((m) => [m.personId, m])).values()];
    const [h] = await tx
      .select({ id: household.id })
      .from(household)
      .where(and(eq(household.id, householdId), eq(household.communityId, communityId)));
    if (!h) throw new ORPCError('NOT_FOUND', { message: 'Household not found' });
    if (unique.length) {
      const found = await tx
        .select({ id: person.id })
        .from(person)
        .where(
          and(
            inArray(
              person.id,
              unique.map((m) => m.personId),
            ),
            inCommunity,
          ),
        );
      if (found.length !== unique.length)
        throw new ORPCError('BAD_REQUEST', { message: 'Everyone in a household must be in this house church' });
    }
    await tx.delete(householdMember).where(eq(householdMember.householdId, householdId));
    if (unique.length) await tx.insert(householdMember).values(unique.map((m) => ({ householdId, ...m })));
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
    async groupMembers(groupIds: string[]) {
      if (!groupIds.length) return [];
      const gs = await db
        .select({ id: group.id, kind: group.kind })
        .from(group)
        .where(and(eq(group.communityId, communityId), inArray(group.id, groupIds)));
      const out = new Set<string>();
      const plain = gs.filter((g) => g.kind !== 'everyone').map((g) => g.id);
      if (gs.some((g) => g.kind === 'everyone')) {
        const all = await db
          .select({ id: person.id })
          .from(person)
          .where(and(inCommunity, isNull(person.archivedAt)));
        for (const r of all) out.add(r.id);
      }
      if (plain.length) {
        const rows = await db
          .select({ id: person.id })
          .from(groupMember)
          .innerJoin(person, eq(person.id, groupMember.personId))
          .where(and(inArray(groupMember.groupId, plain), inCommunity, isNull(person.archivedAt)));
        for (const r of rows) out.add(r.id);
      }
      return [...out];
    },
    async groupsOf(personId: string) {
      const mine = await db
        .select({ id: group.id })
        .from(groupMember)
        .innerJoin(group, eq(group.id, groupMember.groupId))
        .where(and(eq(groupMember.personId, personId), eq(group.communityId, communityId)));
      const every = await db
        .select({ id: group.id })
        .from(group)
        .where(and(eq(group.communityId, communityId), eq(group.kind, 'everyone')));
      return [...new Set([...mine.map((r) => r.id), ...every.map((r) => r.id)])];
    },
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
    async listGroups(opts?: { includeEveryone?: boolean }): Promise<DirectoryGroup[]> {
      const gs = await db
        .select()
        .from(group)
        .where(and(eq(group.communityId, communityId), opts?.includeEveryone ? undefined : ne(group.kind, 'everyone')))
        .orderBy(asc(group.name));
      if (!gs.length) return [];
      const ms = await db
        .select({ groupId: groupMember.groupId, personId: groupMember.personId })
        .from(groupMember)
        .innerJoin(person, eq(person.id, groupMember.personId))
        .where(
          and(
            inArray(
              groupMember.groupId,
              gs.map((g) => g.id),
            ),
            inCommunity,
            isNull(person.archivedAt),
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
      const email = normEmail(input.email);
      refuseReserved(email);
      const [r] = await db
        .insert(person)
        .values({ ...input, communityId, email })
        .returning();
      return toPerson(r!);
    },
    async updatePerson(id, patch) {
      const values = { ...patch, updatedAt: new Date() } as Record<string, unknown>;
      return db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(person)
          .where(and(eq(person.id, id), inCommunity));
        if (!before) throw new Error('Person not found');
        let newEmail: string | null | undefined;
        if (patch.email !== undefined) {
          newEmail = normEmail(patch.email);
          refuseReserved(newEmail, before.email);
          values.email = newEmail;
        }
        const emailChanged = newEmail !== undefined && newEmail !== normEmail(before.email);
        if (emailChanged) {
          const [user] = await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.personId, id));
          if (user) {
            // The sign-in email follows the directory email; an account cannot exist without one.
            if (!newEmail) throw new ORPCError('BAD_REQUEST', { message: 'This person has an account, so they need an email address' });
            await tx.update(authUser).set({ email: newEmail, updatedAt: new Date() }).where(eq(authUser.id, user.id));
            // A changed sign-in email ends every open session of that account.
            await tx.delete(authSession).where(eq(authSession.userId, user.id));
            // ...and so does everything else that could still sign in as the old identity: linked social accounts
            // (the password account stays: it is keyed to the user), unused invites, pending reset/verification tokens.
            await tx.delete(authAccount).where(and(eq(authAccount.userId, user.id), ne(authAccount.providerId, 'credential')));
            await tx
              .update(invite)
              .set({ usedAt: new Date() })
              .where(and(eq(invite.personId, id), isNull(invite.usedAt)));
            await tx
              .delete(authVerification)
              .where(or(eq(authVerification.value, user.id), eq(authVerification.identifier, normEmail(before.email) ?? '')));
          }
        }
        const [r] = await tx.update(person).set(values).where(eq(person.id, id)).returning();
        return toPerson(r!);
      });
    },
    async emailInUse(email) {
      const e = normEmail(email);
      if (!e) return false;
      if (reserved.has(e)) return true;
      const [r] = await db.select({ id: person.id }).from(person).where(sql`lower(${person.email}) = ${e}`).limit(1);
      return !!r;
    },
    async archivePerson(id, archived) {
      await db
        .update(person)
        .set({ archivedAt: archived ? new Date() : null })
        .where(and(eq(person.id, id), inCommunity));
    },
    async createHousehold(input) {
      const id = await db.transaction(async (tx) => {
        const [h] = await tx
          .insert(household)
          .values({ communityId, name: input.name, address: input.address ?? null })
          .returning();
        if (input.members) await setMembers(tx as unknown as Db, h!.id, input.members);
        return h!.id;
      });
      return (await svc.getHousehold(id))!;
    },
    async updateHousehold(id, patch) {
      const { members, ...rest } = patch;
      await db.transaction(async (tx) => {
        const [own] = await tx
          .select({ id: household.id })
          .from(household)
          .where(and(eq(household.id, id), eq(household.communityId, communityId)));
        if (!own) throw new ORPCError('NOT_FOUND', { message: 'Household not found' });
        if (members) await setMembers(tx as unknown as Db, id, members);
        if (Object.keys(rest).length) await tx.update(household).set(rest).where(eq(household.id, id));
      });
      const h = await svc.getHousehold(id);
      if (!h) throw new Error('Household not found');
      return h;
    },
  };
  return svc;
}
