import { type GrantRule, evaluateCan, evaluateCanAny } from '@hct/contracts';
import type { Db } from '@hct/kernel-sdk';
import { authUser, grant, group, groupMember } from '@hct/kernel-sdk/db';
import { and, eq, inArray, isNull, or } from '@hct/kernel-sdk/db';

export { evaluateCan, evaluateCanAny };

/**
 * A person's grants: their own, their groups' (including the automatic Everyone group of their
 * house church), in their house church, plus install-wide (community null) ones.
 */
export async function loadGrants(db: Db, personId: string, communityId: string | null): Promise<GrantRule[]> {
  const memberOf = await db.select({ id: groupMember.groupId }).from(groupMember).where(eq(groupMember.personId, personId));
  const groupIds = memberOf.map((r) => r.id);
  if (communityId) {
    const everyone = await db
      .select({ id: group.id })
      .from(group)
      .where(and(eq(group.communityId, communityId), eq(group.kind, 'everyone')));
    for (const e of everyone) groupIds.push(e.id);
  }
  const who = groupIds.length ? or(eq(grant.personId, personId), inArray(grant.groupId, groupIds)) : eq(grant.personId, personId);
  const where = communityId
    ? and(who, or(eq(grant.communityId, communityId), isNull(grant.communityId)))
    : and(who, isNull(grant.communityId));
  const rows = await db
    .select({ permission: grant.permission, scope: grant.scope, communityId: grant.communityId })
    .from(grant)
    .where(where);
  // install-wide rows may only ever carry church.admin
  return rows
    .filter((r) => r.communityId !== null || r.permission === 'church.admin')
    .map((r) => ({ permission: r.permission, scope: r.scope }));
}

export { authUser };
