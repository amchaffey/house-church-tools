import { capabilityContracts } from '@hct/contracts';
import type { EmailDef, JobDef, ModuleManifest, PermissionDef } from '@hct/kernel-sdk';
import { schemaNameFor } from '@hct/kernel-sdk/db';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { is } from 'drizzle-orm';
import { CORE_MODULES } from './release.ts';

/** Permissions the kernel itself declares. */
export const KERNEL_PERMISSIONS: Record<string, PermissionDef & { module: string }> = {
  'church.admin': { label: 'Administer the church (all house churches, install-wide)', module: 'core' },
  'admin.manage': { label: 'Manage this house church (accounts, groups, fields, emails)', module: 'core' },
  'core.page': { label: 'Edit the house church page', module: 'core' },
  'core.notes.leaders': { label: 'See notes marked Leaders', module: 'core' },
};

export const KERNEL_EMAIL_PREFIXES = ['identity.', 'meetings.'];

export class ModuleRegistry {
  readonly modules = new Map<string, ModuleManifest>();

  constructor(manifests: ModuleManifest[], extraEmails: EmailDef<any>[] = []) {
    for (const m of manifests) this.add(m);
    this.kernelEmails = extraEmails;
  }
  readonly kernelEmails: EmailDef<any>[];

  private add(m: ModuleManifest) {
    if (!/^[a-z][a-z0-9-]*$/.test(m.id)) throw new Error(`Module id "${m.id}" must match [a-z][a-z0-9-]*`);
    if (this.modules.has(m.id)) throw new Error(`Duplicate module id "${m.id}"`);
    if (CORE_MODULES.has(m.id) && !['people', 'admin'].includes(m.id)) throw new Error(`"${m.id}" is reserved`);
    for (const key of Object.keys(m.permissions)) {
      if (!key.startsWith(`${m.id}.`)) throw new Error(`Permission "${key}" must start with "${m.id}."`);
    }
    for (const [who, keys] of Object.entries(m.defaultGrants ?? {})) {
      for (const key of keys ?? []) {
        if (key === '*' || key === 'church.admin' || !key.startsWith(`${m.id}.`))
          throw new Error(`defaultGrants.${who} key "${key}" of "${m.id}" must start with "${m.id}." (never "*" or church.admin)`);
      }
    }
    if (!m.permissions[`${m.id}.access`]) throw new Error(`Module "${m.id}" must declare "${m.id}.access"`);
    for (const t of Object.values(m.db ?? {})) {
      if (is(t, PgTable)) {
        const cfg = getTableConfig(t);
        if (cfg.schema !== schemaNameFor(m.id))
          throw new Error(`Table "${cfg.name}" of "${m.id}" must be in schema "${schemaNameFor(m.id)}" (use moduleDb)`);
      }
    }
    for (const name of [...Object.keys(m.provides ?? {})]) {
      if (!(name in capabilityContracts)) throw new Error(`"${m.id}" provides unknown capability "${name}" (add it to @hct/contracts)`);
    }
    for (const e of m.emails ?? []) {
      if (!e.key.startsWith(`${m.id}.`)) throw new Error(`Email key "${e.key}" must start with "${m.id}."`);
    }
    this.modules.set(m.id, m);
  }

  ids() {
    return [...this.modules.keys()];
  }
  get(id: string) {
    return this.modules.get(id);
  }

  /** Every permission with its owning module (for Admin). */
  permissions() {
    const out: { key: string; label: string; scoped: boolean; module: string }[] = [];
    for (const [key, p] of Object.entries(KERNEL_PERMISSIONS)) out.push({ key, label: p.label, scoped: !!p.scoped, module: p.module });
    for (const m of this.modules.values())
      for (const [key, p] of Object.entries(m.permissions)) out.push({ key, label: p.label, scoped: !!p.scoped, module: m.id });
    return out;
  }

  providers(name: string): { moduleId: string; fn: (input: unknown, ctx: any) => unknown }[] {
    const out: { moduleId: string; fn: (input: unknown, ctx: any) => unknown }[] = [];
    for (const m of this.modules.values()) {
      const fn = (m.provides as Record<string, any> | undefined)?.[name];
      if (fn) out.push({ moduleId: m.id, fn });
    }
    return out;
  }

  /** All emails with the module that owns them. */
  emails(): { moduleId: string; def: EmailDef<any> }[] {
    const out = this.kernelEmails.map((def) => ({ moduleId: def.key.split('.')[0] ?? 'core', def }));
    for (const m of this.modules.values()) for (const def of m.emails ?? []) out.push({ moduleId: m.id, def });
    return out;
  }
  email(key: string) {
    return this.emails().find((e) => e.def.key === key);
  }

  jobs(): { moduleId: string; job: JobDef }[] {
    const out: { moduleId: string; job: JobDef }[] = [];
    for (const m of this.modules.values()) for (const job of m.jobs ?? []) out.push({ moduleId: m.id, job });
    return out;
  }
}
