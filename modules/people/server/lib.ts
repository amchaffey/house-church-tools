import type { FieldDef, ModuleContext, Person } from '@hct/kernel-sdk';
import { ORPCError } from '@hct/kernel-sdk';

export const fullName = (p: Pick<Person, 'firstName' | 'lastName'>) => `${p.firstName} ${p.lastName}`.trim();

/** Custom fields this viewer may see: Everyone, Leaders (leaders and admins), Admins. */
export async function visibleFieldDefs(ctx: ModuleContext): Promise<FieldDef[]> {
  const defs = await ctx.directory.listFieldDefs();
  const admin = await ctx.can('admin.manage');
  const leader = admin || (await ctx.can('core.notes.leaders'));
  return defs.filter((d) => d.visibleTo === 'everyone' || (d.visibleTo === 'leaders' && leader) || (d.visibleTo === 'admins' && admin));
}

export function pickCustom(defs: FieldDef[], custom: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of defs) if (custom[d.key] !== undefined && custom[d.key] !== null && custom[d.key] !== '') out[d.key] = custom[d.key];
  return out;
}

/**
 * Merge submitted custom values into the stored ones. Only fields the viewer may see are touched; values are
 * coerced to the field type and empty values are removed.
 */
export function mergeCustom(defs: FieldDef[], existing: Record<string, unknown>, input: Record<string, unknown> | undefined) {
  const next = { ...existing };
  if (!input) return next;
  for (const d of defs) {
    if (!(d.key in input)) continue;
    const v = input[d.key];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) {
      delete next[d.key];
      continue;
    }
    switch (d.type) {
      case 'number': {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new ORPCError('BAD_REQUEST', { message: `${d.label} must be a number` });
        next[d.key] = n;
        break;
      }
      case 'boolean':
        next[d.key] = v === true || v === 'true';
        break;
      case 'multiselect':
        next[d.key] = (Array.isArray(v) ? v : [v]).map(String).filter((x) => d.options.includes(x));
        break;
      case 'select':
        next[d.key] = d.options.includes(String(v)) ? String(v) : undefined;
        if (next[d.key] === undefined) delete next[d.key];
        break;
      default:
        next[d.key] = String(v);
    }
  }
  return next;
}

export const isUniqueViolation = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string }; message?: string };
  return x?.code === '23505' || x?.cause?.code === '23505' || /person_email_lower_uq|duplicate key/i.test(x?.message ?? '');
};

export const emailTaken = () => new ORPCError('BAD_REQUEST', { message: 'Someone already has this email address.' });
