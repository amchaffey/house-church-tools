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

/** The map always has two sides, set by gender. Nothing else. */
export const SIDES = [
  { value: 'male', label: 'Guys' },
  { value: 'female', label: 'Ladies' },
] as const;
export type Side = (typeof SIDES)[number]['value'];
export const Gender = z.enum(['male', 'female']);

export const isSide = (v: unknown): v is Side => v === 'male' || v === 'female';
/** A person's side from their Directory gender (any case); null when it is not set to male or female. */
export const sideOf = (gender: string | null | undefined): Side | null => {
  const g = (gender ?? '').trim().toLowerCase();
  return isSide(g) ? g : null;
};
export const sideLabel = (side: string) => SIDES.find((s) => s.value === side)?.label ?? side;

export const MinistryMapSettings = z.object({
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
  a: z.string(),
  b: z.string(),
  kind: Kind,
  note: z.string().max(500).optional(),
});
export const ConnectionRef = z.object({ a: z.string(), b: z.string() });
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
  side: Gender,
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
  side: Side;
  leaderPersonId: string | null;
  sort: number;
}
export interface PersonDto {
  id: string;
  firstName: string;
  lastName: string;
  gender: string | null;
  /** Guys or Ladies, from gender; null when gender is not set (they are not on either map) */
  side: Side | null;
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
export interface DiscipleDto {
  makerId: string;
  discipleId: string;
}
export interface MapData {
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

/** Letters shown in a person's circle: first letter of the first name and of the last name, uppercase. */
export const initialsOf = (p: { firstName: string; lastName: string }) =>
  [p.firstName, p.lastName]
    .map((n) => n.trim().charAt(0).toUpperCase())
    .join('')
    .slice(0, 2);
