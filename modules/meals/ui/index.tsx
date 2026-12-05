import { defineModuleUi, useCan, useQuery } from '@hct/kernel-sdk/client';
import type { SidebarItem } from '@hct/ui';
import { Apple, CalendarDays, Settings, Utensils, BookOpen } from 'lucide-react';
import { orpc } from './api.ts';
import { RsvpLinkPage } from './link.tsx';
import { AllergiesPage, MealPage, MealsSettingsPage, MonthPage, ThemesPage } from './pages.tsx';

function Status() {
  const q = useQuery(orpc.month.queryOptions({ input: {} }));
  const next = q.data?.[0];
  return <>{next ? `${next.day}: ${next.theme ?? 'theme not chosen'}, ${next.headcount} for food` : 'No meals planned'}</>;
}

function useSidebar(): SidebarItem[] {
  const { can } = useCan();
  const items: SidebarItem[] = [
    { key: 'month', label: 'Meals', to: '/meals', icon: CalendarDays, exact: true },
    { key: 'allergies', label: 'Allergies', to: '/meals/allergies', icon: Apple },
  ];
  if (can('meals.manage'))
    items.push(
      { key: 'themes', label: 'Theme library', to: '/meals/themes', icon: BookOpen },
      { key: 'settings', label: 'Settings', to: '/meals/settings', icon: Settings },
    );
  return items;
}

export default defineModuleUi({
  tile: { hue: 'tomato', icon: Utensils, label: 'Meals', Status },
  routes: [
    { path: '/', component: MonthPage },
    { path: '/meeting/$meetingId', component: MealPage },
    { path: '/allergies', component: AllergiesPage },
    { path: '/themes', component: ThemesPage, permission: 'meals.manage' },
    { path: '/settings', component: MealsSettingsPage, permission: 'meals.manage' },
  ],
  sidebar: useSidebar,
  linkPages: { rsvp: RsvpLinkPage },
});
