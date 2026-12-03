import { z } from 'zod';

/**
 * Parameter schemas for each constraint plugin. The server plugin (compile + evaluate) and the
 * small settings form in the UI both read these.
 */
export const constraintParams = {
  available: z.object({}),
  slotCount: z.object({}),
  notAssignedIn: z.object({ schedules: z.array(z.string()).default([]) }),
  parentPresent: z.object({}),
  pairing: z.object({
    rule: z.enum(['sameGender', 'differentHouseholds']).default('sameGender'),
    strength: z.enum(['hard', 'soft']).default('hard'),
    weight: z.number().min(0).max(100).default(4),
  }),
  fairLoad: z.object({
    windowWeeks: z.number().int().min(0).max(260).default(26),
    weight: z.number().min(0).max(100).default(10),
  }),
  spreadOut: z.object({
    weeks: z.number().int().min(1).max(52).default(4),
    weight: z.number().min(0).max(100).default(3),
  }),
} as const;

export type ConstraintKey = keyof typeof constraintParams;

export const constraintLabels: Record<ConstraintKey, { name: string; hint: string }> = {
  available: { name: 'Available', hint: 'Nobody is assigned on a night they marked unavailable.' },
  slotCount: { name: 'Slots per meeting', hint: 'Every meeting that needs this schedule gets the full number of people.' },
  notAssignedIn: { name: 'Not also serving in', hint: 'Nobody serves here on a night they serve in the listed schedules.' },
  parentPresent: { name: 'Parent present', hint: 'At least one worker is an adult in a household with a child in care that night.' },
  pairing: { name: 'Pairing', hint: 'Same gender, or workers from different households.' },
  fairLoad: { name: 'Fair load', hint: 'Spreads turns evenly over a rolling window.' },
  spreadOut: { name: 'Spread out', hint: 'Avoids turns that are close together.' },
};

export const ConstraintSpec = z.object({ plugin: z.string(), params: z.record(z.string(), z.unknown()).default({}) });
export type ConstraintSpec = z.infer<typeof ConstraintSpec>;
