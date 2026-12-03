import { z } from 'zod';

/* ---------- settings (one Zod-validated row in core.setting) ---------- */

export const HEAT_COLORS = ['grey', 'green-light', 'green', 'gold', 'orange', 'red'] as const;
export type HeatColor = (typeof HEAT_COLORS)[number];

export const DEFAULT_HEAT: { min: number; color: HeatColor }[] = [
  { min: 0, color: 'grey' },
  { min: 1, color: 'green-light' },
  { min: 2, color: 'green' },
  { min: 3, color: 'gold' },
  { min: 4, color: 'orange' },
  { min: 5, color: 'red' },
];

export const MinistryMapSettings = z.object({
  split: z
    .object({
      /** `gender`, or the key of a custom Directory field */
      field: z.string().default('gender'),
      /** split value (as stored in the Directory) -> label shown on the map */
      labels: z.record(z.string(), z.string()).default({ male: 'Guys', female: 'Ladies' }),
    })
    .default({ field: 'gender', labels: { male: 'Guys', female: 'Ladies' } }),
  heat: z
    .array(z.object({ min: z.number().int().min(0), color: z.enum(HEAT_COLORS) }))
    .min(1)
    .default(DEFAULT_HEAT),
  linesDefault: z.enum(['hidden', 'shown']).default('hidden'),
  /** Contributions to the `person.actions` slot that show in the side panel (module id before the first dot). */
  personActions: z.array(z.string()).default(['prayer.request']),
});
export type MinistryMapSettings = z.infer<typeof MinistryMapSettings>;

/* ---------- API shapes ---------- */

export const Kind = z.enum(['connection', 'planned']);
export type Kind = z.infer<typeof Kind>;

export const PlacementItem = z.object({
  personId: z.string(),
  tierId: z.string(),
  dgroupId: z.string().nullable(),
  sort: z.number().int(),
});
export type PlacementItem = z.infer<typeof PlacementItem>;

export const PlacementApply = z.object({
  set: z.array(PlacementItem).max(500).default([]),
  remove: z.array(z.string()).max(500).default([]),
});
export type PlacementApply = z.infer<typeof PlacementApply>;

export const ConnectionInput = z.object({
  sessionId: z.string(),
  a: z.string(),
  b: z.string(),
  kind: Kind,
  note: z.string().max(500).optional(),
});
export const ConnectionRef = z.object({ sessionId: z.string(), a: z.string(), b: z.string() });
export const DiscipleInput = z.object({ makerId: z.string(), discipleId: z.string() });

export const TierInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(60),
  description: z.string().max(200).default(''),
  holdsGroups: z.boolean().default(false),
  overlooked: z.boolean().default(true),
});
export const DGroupInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(60),
  splitValue: z.string().max(60),
  leaderPersonId: z.string().nullable().default(null),
});

export interface TierDto {
  id: string;
  name: string;
  description: string;
  sort: number;
  holdsGroups: boolean;
  overlooked: boolean;
}
export interface GroupDto {
  id: string;
  name: string;
  splitValue: string;
  leaderPersonId: string | null;
  sort: number;
}
export interface PersonDto {
  id: string;
  firstName: string;
  lastName: string;
  gender: string | null;
  /** value of the configured split field */
  splitValue: string | null;
  status: string;
  tierId: string;
  dgroupId: string | null;
  sort: number;
}
export interface ConnectionDto {
  a: string;
  b: string;
  kind: Kind;
  note: string;
}
export interface SessionDto {
  id: string;
  name: string;
  status: 'open' | 'closed';
  startedAt: Date;
  closedAt: Date | null;
  connectionCount?: number;
}
export interface DiscipleDto {
  makerId: string;
  discipleId: string;
}
export interface MapData {
  session: SessionDto | null;
  openSession: SessionDto | null;
  tiers: TierDto[];
  groups: GroupDto[];
  people: PersonDto[];
  connections: ConnectionDto[];
  /** manual disciple links only; group links are derived on both sides with `derivedDisciples` */
  disciples: DiscipleDto[];
  settings: MinistryMapSettings;
}

export const personName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

/** a_id < b_id, the stored order of a pair */
export const pair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);
export const pairKey = (x: string, y: string) => pair(x, y).join('|');
