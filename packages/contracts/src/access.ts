/** Pure permission evaluation, shared by the server (`can`) and the client (`useCan`). */

export interface GrantRule {
  permission: string;
  /** null/undefined = all scopes. Otherwise a scope key such as a schedule type id. */
  scope?: string | null;
}

export const ALL_PERMISSIONS = '*';
/** Install-wide permission. `*` never implies it. */
export const CHURCH_ADMIN = 'church.admin';

function permissionMatches(granted: string, wanted: string): boolean {
  if (granted === wanted) return true;
  // `*` is the house church admin wildcard: everything except install-wide church.admin.
  return granted === ALL_PERMISSIONS && wanted !== CHURCH_ADMIN;
}

/**
 * can(grants, permission)          -> holds it for ALL scopes (an unscoped grant)
 * can(grants, permission, scope)   -> holds it unscoped OR scoped to exactly that scope
 */
export function evaluateCan(grants: readonly GrantRule[], permission: string, scope?: string): boolean {
  return grants.some((g) => {
    if (!permissionMatches(g.permission, permission)) return false;
    if (g.scope == null) return true;
    return scope !== undefined && g.scope === scope;
  });
}

/** True if the user holds the permission at all, even only for some scopes (for showing UI). */
export function evaluateCanAny(grants: readonly GrantRule[], permission: string): boolean {
  return grants.some((g) => permissionMatches(g.permission, permission));
}

/** The scopes a user holds a permission for. `'all'` means unscoped. */
export function scopesFor(grants: readonly GrantRule[], permission: string): 'all' | string[] {
  const scopes = new Set<string>();
  for (const g of grants) {
    if (!permissionMatches(g.permission, permission)) continue;
    if (g.scope == null) return 'all';
    scopes.add(g.scope);
  }
  return [...scopes];
}

/** Who "Invite all not invited" reaches: adult members with an email. Children and visitors are invited one by one. */
export function isBulkInvitable(p: { personStatus: string; email: string | null; householdRole: 'adult' | 'child' | null }): boolean {
  return p.personStatus === 'member' && !!p.email && p.householdRole !== 'child';
}
