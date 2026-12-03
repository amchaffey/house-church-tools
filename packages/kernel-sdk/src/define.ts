import type { CapabilityInput, CapabilityName, CapabilityOutput, EventEnvelope } from '@hct/contracts';
import type { ReactElement } from 'react';
import type { z } from 'zod';
import type { ModuleContext } from './types.ts';

export interface PermissionDef {
  /** Plain description shown in Admin ("Coordinate a schedule"); the key is shown underneath. */
  label: string;
  /** True when a grant may be scoped (e.g. to one schedule type). */
  scoped?: boolean;
}

export type Provides = {
  [K in CapabilityName]?: (input: CapabilityInput<K>, ctx: ModuleContext) => Promise<CapabilityOutput<K>> | CapabilityOutput<K>;
};

export type EventHandler = (event: EventEnvelope, ctx: ModuleContext) => Promise<void>;

/**
 * A scheduled job is an idempotent SWEEP of whatever is due. The app sleeps when idle, so the kernel runs
 * every sweep on startup and on each hourly wake-up (POST /internal/wake), once per enabled community,
 * never at an exact minute. A sweep must look at `now`, find what is due and not yet done, do it, and record it
 * (so running twice does nothing). Example: "send RSVP emails for meetings starting within 4 days that have none sent".
 */
export interface JobDef {
  /** Unique within the module. */
  key: string;
  sweep: (ctx: ModuleContext, now: Date) => Promise<void>;
}
export const defineJob = (job: JobDef): JobDef => job;

export interface EmailRenderArgs<P> {
  props: P;
  /** Subject after placeholder substitution (admin-editable). */
  subject: string;
  /** Opening line after placeholder substitution (admin-editable). */
  opening: string;
  recipient: { name: string; email: string };
  community: { name: string };
  appUrl: string;
}

export interface EmailDef<P = unknown> {
  /** Full key: `<moduleId>.<name>`, e.g. 'prayer.reminder'. */
  key: string;
  /** Shown in Admin › Emails. */
  name: string;
  /** Plain words: "Monday 9 AM before each meeting". */
  trigger: string;
  defaultTiming?: string;
  /** Default subject; may contain {placeholders}. Editable in Admin. */
  subject: string;
  /** Default opening line; may contain {placeholders}. Editable in Admin. */
  opening: string;
  /** Placeholder names available in subject/opening: values come from `props` plus first_name, community_name. */
  variables?: string[];
  /** Props schema (parsed on every send). */
  props: z.ZodType<P>;
  /** Build the message body with React Email (`@hct/kernel-sdk/email` has EmailShell/EmailButton). */
  render: (args: EmailRenderArgs<P>) => ReactElement;
  /** Set false to start switched off. */
  defaultEnabled?: boolean;
}
export const defineEmail = <P>(email: EmailDef<P>): EmailDef<P> => email;

export interface ModuleManifest {
  /** Lower-case id, [a-z][a-z0-9-]*. Also the URL segment and API prefix (/api/<id>). Postgres schema = id with '-' -> '_'. */
  id: string;
  /** Keys MUST start with `<id>.`. Declare `<id>.access`. */
  permissions: Record<string, PermissionDef>;
  /** Drizzle tables (Postgres schema `<id>`), exported from your schema file. */
  db?: Record<string, unknown>;
  /** Capabilities this module provides, implemented as functions. */
  provides?: Provides;
  /** Event handlers keyed by event type. */
  on?: Record<string, EventHandler>;
  /** oRPC router mounted at /api/<id>. */
  api?: any;
  jobs?: JobDef[];
  emails?: EmailDef<any>[];
  /** Zod schema for this module's settings row (give every field a default). */
  settings?: z.ZodType;
  /** 'community' (default) or declare a cross-community read (Songbook shared songs only). */
  tenancy?: 'community' | { kind: 'community'; crossCommunityRead?: boolean; crossCommunityUpdate?: boolean };
  /** Granted automatically (once) when the module is first seen in a house church. */
  defaultGrants?: { everyone?: string[]; leaders?: string[] };
  /** Accepted for compatibility with the design doc; the server ignores it. The web app imports the UI directly. */
  ui?: () => Promise<unknown>;
}

export function defineModule<const M extends ModuleManifest>(manifest: M): M {
  return manifest;
}

export function crossCommunityRead(m: Pick<ModuleManifest, 'tenancy'>): boolean {
  return typeof m.tenancy === 'object' && m.tenancy.crossCommunityRead === true;
}

export function crossCommunityUpdate(m: Pick<ModuleManifest, 'tenancy'>): boolean {
  return typeof m.tenancy === 'object' && m.tenancy.crossCommunityUpdate === true;
}
