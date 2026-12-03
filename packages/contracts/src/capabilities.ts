import { z } from 'zod';
import { Ref, ResolvedRef } from './ref.ts';
import { Section } from './section.ts';

/**
 * Capability contracts: every cross-module call goes through one of these.
 * - `multi: true`  -> every available module that provides it contributes; results are concatenated.
 * - `multi: false` -> exactly one provider (the first available one wins).
 * - `client: true` -> may be called from the browser through `useCapability` (the provider
 *   still enforces the viewer's rules; `viewerId` is overwritten with the caller).
 *
 * To add a capability: add an entry here (one commit, append-only), then `provides` it in the
 * providing module's manifest and call it with `ctx.capabilities`.
 */
export interface CapabilityContract<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType, M extends boolean = boolean> {
  multi: M;
  client: boolean;
  input: I;
  output: O;
}

const cap = <I extends z.ZodType, O extends z.ZodType, const M extends boolean>(c: CapabilityContract<I, O, M>) => c;

export const capabilityContracts = {
  /** Sections for a person's profile / prayer email. Each provider applies its own viewer rules. */
  'profile.summary': cap({
    multi: true,
    client: true,
    input: z.object({
      personId: z.string(),
      viewerId: z.string(),
      context: z.enum(['profile', 'prayer']),
    }),
    output: z.array(Section),
  }),

  /** Text lines for a meeting (also written to the Google Calendar event). */
  'meeting.fragments': cap({
    multi: true,
    client: true,
    input: z.object({ meetingIds: z.array(z.string()) }),
    output: z.array(
      z.object({
        meetingId: z.string(),
        key: z.string(),
        label: z.string(),
        text: z.string(),
        href: z.string().optional(),
        order: z.number(),
      }),
    ),
  }),

  /** Who does what on a meeting (provided by Scheduling). */
  'meeting.assignments': cap({
    multi: false,
    client: true,
    input: z.object({ meetingId: z.string() }),
    output: z.array(z.object({ scheduleKey: z.string(), slot: z.string(), assignee: Ref })),
  }),

  /** Who is coming (provided by Meals, from household RSVPs). */
  'meeting.attendees': cap({
    multi: false,
    client: true,
    input: z.object({ meetingId: z.string() }),
    output: z.array(z.object({ person: Ref, guests: z.number().optional() })),
  }),

  /** A maker's disciples (provided by Ministry Map). */
  'relations.disciplesOf': cap({
    multi: false,
    client: false,
    input: z.object({ makerPersonId: z.string() }),
    output: z.array(z.object({ person: Ref, via: z.enum(['dgroup', 'map']) })),
  }),

  /** People a maker added by hand to a discipleship tool (Pipeline provides, only to the maker themselves). */
  'relations.handAdded': cap({
    multi: true,
    client: false,
    input: z.object({ makerPersonId: z.string() }),
    output: z.array(z.object({ person: Ref })),
  }),

  /** Resolve Refs to labels/links. Each provider returns only the refs it owns. */
  'refs.resolve': cap({
    multi: true,
    client: true,
    input: z.object({ refs: z.array(Ref) }),
    output: z.array(ResolvedRef),
  }),

  /** Extra events to put on the Google Calendar (Agenda is a provider; Calendar consumes). */
  'calendar.events': cap({
    multi: true,
    client: false,
    input: z.object({ range: z.object({ from: z.date(), to: z.date() }) }),
    output: z.array(
      z.object({
        key: z.string(),
        title: z.string(),
        starts_at: z.date(),
        ends_at: z.date(),
        location: z.string().nullable(),
        description: z.string().optional(),
        attendeeEmails: z.array(z.string()).optional(),
        cancelled: z.boolean(),
      }),
    ),
  }),
} satisfies Record<string, CapabilityContract>;

export type CapabilityName = keyof typeof capabilityContracts;
export type CapabilityInput<N extends CapabilityName> = z.input<(typeof capabilityContracts)[N]['input']>;
export type CapabilityOutput<N extends CapabilityName> = z.output<(typeof capabilityContracts)[N]['output']>;

type Contracts = typeof capabilityContracts;
export type MultiCapabilityName = { [K in CapabilityName]: Contracts[K]['multi'] extends true ? K : never }[CapabilityName];
export type SingleCapabilityName = Exclude<CapabilityName, MultiCapabilityName>;
