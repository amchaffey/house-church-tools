/**
 * Extension point for kernel-owned screens that are not modules (the Admin area, the real Dashboard).
 * Add routes here; they render inside the signed-in shell (top bar). Paths are absolute, e.g. '/admin'.
 * Admin should use <ToolLayout> with its own sidebar and hue 'stone'.
 */
import type { ComponentType } from 'react';
import { Navigate } from '@tanstack/react-router';
import { Accounts } from './admin/Accounts.tsx';
import { ChurchAdmins, ChurchSettings, HouseChurches } from './admin/Church.tsx';
import { Community } from './admin/Community.tsx';
import { Coordinators } from './admin/Coordinators.tsx';
import { Emails } from './admin/Emails.tsx';
import { Fields } from './admin/Fields.tsx';
import { GroupPage, Groups } from './admin/Groups.tsx';
import { PageTool } from './page/PageTool.tsx';
import { AccountPage } from './pages/Account.tsx';
import { DashboardPage } from './dashboard/DashboardPage.tsx';

export interface CoreRoute {
  path: string;
  component: ComponentType;
}
const AdminHome = () => <Navigate to="/admin/accounts" replace />;
const OldPageAdmin = () => <Navigate to="/page" replace />;

export const coreRoutes: CoreRoute[] = [
  { path: '/admin', component: AdminHome },
  { path: '/admin/accounts', component: Accounts },
  { path: '/admin/groups', component: Groups },
  { path: '/admin/groups/$groupId', component: GroupPage },
  { path: '/admin/coordinators', component: Coordinators },
  { path: '/admin/fields', component: Fields },
  { path: '/admin/community', component: Community },
  { path: '/admin/page', component: OldPageAdmin },
  { path: '/page', component: PageTool },
  { path: '/admin/emails', component: Emails },
  { path: '/admin/church/house-churches', component: HouseChurches },
  { path: '/admin/church/settings', component: ChurchSettings },
  { path: '/admin/church/admins', component: ChurchAdmins },
  { path: '/account', component: AccountPage },
];

/** Set to a component to replace the placeholder dashboard (the real one adds GlassBackdrop). */
export const dashboardOverride: { Component: ComponentType | null } = { Component: DashboardPage };
