/**
 * Extension point for kernel-owned screens that are not modules (the Admin area, the real Dashboard).
 * Add routes here; they render inside the signed-in shell (top bar). Paths are absolute, e.g. '/admin'.
 * Admin should use <ToolLayout> with its own sidebar and hue 'stone'.
 */
import type { ComponentType } from 'react';
import { DashboardPage } from './dashboard/DashboardPage.tsx';

export interface CoreRoute {
  path: string;
  component: ComponentType;
}
export const coreRoutes: CoreRoute[] = [];

/** Set to a component to replace the placeholder dashboard (the real one adds GlassBackdrop). */
export const dashboardOverride: { Component: ComponentType | null } = { Component: DashboardPage };
