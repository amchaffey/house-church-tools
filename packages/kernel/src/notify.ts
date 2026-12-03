import type { Db, EmailDef, NotifyService, Recipient, ReleaseMode, SendResult } from '@hct/kernel-sdk';
import { and, community, eq, moduleRelease, outbox, person } from '@hct/kernel-sdk/db';
import { render } from '@react-email/render';
import nodemailer from 'nodemailer';
import type { Env } from './config.ts';
import { readSettingRow, writeSettingRow } from './settings.ts';
import type { ModuleRegistry } from './registry.ts';
import { effectiveMode, sideEffectPolicy } from './release.ts';

export interface EmailConfigEntry {
  enabled?: boolean;
  subject?: string;
  opening?: string;
  timing?: string;
}
export type EmailConfig = Record<string, EmailConfigEntry>;

/** Locked emails ignore the Admin switch (sign-in must always work). */
const LOCKED = new Set(['identity.invite', 'identity.password_reset']);

export const fillPlaceholders = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);

export async function getEmailConfig(db: Db, communityId: string): Promise<EmailConfig> {
  const row = await readSettingRow(db, 'notify', communityId);
  return (row.emails as EmailConfig | undefined) ?? {};
}
export async function setEmailConfig(db: Db, communityId: string, key: string, entry: EmailConfigEntry) {
  const row = await readSettingRow(db, 'notify', communityId);
  const emails = { ...((row.emails as EmailConfig | undefined) ?? {}), [key]: entry };
  await writeSettingRow(db, 'notify', communityId, { ...row, emails });
}

export class Mailer {
  private transport: ReturnType<typeof nodemailer.createTransport> | null;
  constructor(private env: Env) {
    this.transport = env.SMTP_HOST
      ? nodemailer.createTransport({
          host: this.env.SMTP_HOST,
          port: this.env.SMTP_PORT,
          secure: this.env.SMTP_PORT === 465,
          auth: this.env.SMTP_USER ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASS } : undefined,
        })
      : null;
  }
  get configured() {
    return !!this.transport;
  }
  async send(msg: { to: string; subject: string; html: string; text: string; fromName: string }) {
    if (!this.transport) throw new Error('SMTP not configured');
    const from = this.env.SMTP_FROM ?? this.env.SMTP_USER ?? 'noreply@localhost';
    await this.transport.sendMail({
      from: `"${msg.fromName.replace(/"/g, '')}" <${from.replace(/^.*<|>.*$/g, '')}>`,
      to: msg.to,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    });
  }
}

export interface NotifyDeps {
  db: Db;
  env: Env;
  registry: ModuleRegistry;
  mailer: Mailer;
}

/** Kernel emails a module may send through ctx.notify (everything else under identity./meetings. is the kernel's own). */
export const MODULE_SENDABLE_KERNEL_KEYS = new Set<string>(['meetings.cancelled']);

const STRICTNESS: Record<ReleaseMode, number> = { develop: 0, test: 1, live: 2 };
/** The more restrictive of two release modes (develop < test < live). */
export const stricterMode = (a: ReleaseMode, b: ReleaseMode): ReleaseMode => (STRICTNESS[a] <= STRICTNESS[b] ? a : b);

/**
 * `callerModuleId` is the module whose ctx is sending (omit for the kernel itself). A module may send only its own
 * `<module>.*` emails plus MODULE_SENDABLE_KERNEL_KEYS, and the stricter of the caller's and the template owner's release mode applies.
 */
export function createNotify(deps: NotifyDeps, communityId: string | null, callerModuleId?: string): NotifyService {
  const { registry } = deps;
  return {
    async send(templateKey, to, props) {
      const found = registry.email(templateKey);
      if (!found) throw new Error(`Unknown email "${templateKey}": register it in the module manifest (emails)`);
      if (callerModuleId && !templateKey.startsWith(`${callerModuleId}.`) && !MODULE_SENDABLE_KERNEL_KEYS.has(templateKey))
        throw new Error(`Module "${callerModuleId}" may not send "${templateKey}" (only "${callerModuleId}.*" emails)`);
      return sendEmail(deps, communityId, found.moduleId, found.def, Array.isArray(to) ? to : [to], props, callerModuleId);
    },
  };
}

async function sendEmail(
  deps: NotifyDeps,
  communityId: string | null,
  moduleId: string,
  def: EmailDef<any>,
  to: Recipient[],
  rawProps: unknown,
  callerModuleId?: string,
): Promise<SendResult[]> {
  const { db, env, mailer } = deps;
  const props = def.props.parse(rawProps ?? {});
  const [c] = communityId ? await db.select().from(community).where(eq(community.id, communityId)) : [];
  const communityName = c?.name ?? 'House Church';
  const cfg = (communityId ? (await getEmailConfig(db, communityId))[def.key] : undefined) ?? {};
  const [rel] = await db.select().from(moduleRelease).where(eq(moduleRelease.module, moduleId));
  let mode: ReleaseMode = effectiveMode(moduleId, rel?.mode);
  if (callerModuleId && callerModuleId !== moduleId) {
    const [crel] = await db.select().from(moduleRelease).where(eq(moduleRelease.module, callerModuleId));
    mode = stricterMode(mode, effectiveMode(callerModuleId, crel?.mode));
  }
  const policy = sideEffectPolicy(mode);
  const results: SendResult[] = [];

  if (!LOCKED.has(def.key) && (cfg.enabled ?? def.defaultEnabled ?? true) === false) {
    return to.map(() => ({ to: '', status: 'disabled' as const }));
  }

  for (const r of to) {
    let email: string | null;
    let name: string;
    let first: string;
    if ('personId' in r) {
      const [p] = await db
        .select()
        .from(person)
        .where(and(eq(person.id, r.personId), communityId ? eq(person.communityId, communityId) : undefined));
      email = p?.email ?? null;
      name = p ? `${p.firstName} ${p.lastName}` : '';
      first = p?.firstName ?? '';
    } else {
      email = r.email;
      name = r.name ?? r.email;
      first = (r.name ?? '').split(' ')[0] ?? '';
    }
    if (!email) {
      results.push({ to: '', status: 'skipped' });
      continue;
    }
    const vars: Record<string, string> = { first_name: first, community_name: communityName };
    for (const [k, v] of Object.entries(props as Record<string, unknown>))
      if (typeof v === 'string' || typeof v === 'number') vars[k] = String(v);
    if (typeof vars.startsAt === 'string')
      vars.date = new Date(vars.startsAt).toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        timeZone: c?.timezone,
      });
    const subject = fillPlaceholders(cfg.subject ?? def.subject, vars);
    const opening = fillPlaceholders(cfg.opening ?? def.opening, vars);
    const element = def.render({
      props,
      subject,
      opening,
      recipient: { name, email },
      community: { name: communityName },
      appUrl: env.APP_URL,
    });
    const html = await render(element);
    const text = await render(element, { plainText: true });
    const base = {
      kind: 'email' as const,
      moduleKey: callerModuleId ?? moduleId,
      communityId,
      meta: { template: def.key, originalTo: email },
    };

    if (policy === 'hold' || (policy === 'developer-only' && !env.DEVELOPER_EMAIL)) {
      await db.insert(outbox).values({ ...base, status: 'held', toAddress: email, subject, body: html });
      results.push({ to: email, status: 'held' });
      continue;
    }
    const target = policy === 'developer-only' ? (env.DEVELOPER_EMAIL as string) : email;
    const finalSubject = policy === 'developer-only' ? `[Test, for ${email}] ${subject}` : subject;
    if (!mailer.configured) {
      console.log(`\n[email:console] to=${target} subject=${finalSubject}\n${text}\n`);
      await db.insert(outbox).values({ ...base, status: 'console', toAddress: target, subject: finalSubject, body: html });
      results.push({ to: target, status: 'console' });
      continue;
    }
    try {
      await mailer.send({ to: target, subject: finalSubject, html, text, fromName: communityName });
      await db.insert(outbox).values({ ...base, status: 'sent', toAddress: target, subject: finalSubject });
      results.push({ to: target, status: 'sent' });
    } catch (e) {
      await db
        .insert(outbox)
        .values({ ...base, status: 'failed', toAddress: target, subject: finalSubject, meta: { ...base.meta, error: String(e) } });
      results.push({ to: target, status: 'failed' });
    }
  }
  return results;
}
