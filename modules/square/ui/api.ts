import { createModuleApi } from '@hct/kernel-sdk/client';
import type { router } from '../server/router.ts';

export const { client, orpc } = createModuleApi<typeof router>('square');

/** Stage colours, used everywhere a stage is marked: blue, amber, red, green. */
export const STAGE_COLOR = ['var(--hue-blue)', 'var(--hue-gold)', 'var(--hue-tomato)', 'var(--hue-pine)'] as const;
export const stageTint = (stage: number) => `color-mix(in srgb, ${STAGE_COLOR[stage - 1]} 14%, var(--card))`;
