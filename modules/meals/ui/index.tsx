import { defineModuleUi, useCan, useQuery } from '@hct/kernel-sdk/client';
import type { SidebarItem } from '@hct/ui';
import { Apple, CalendarDays, Settings, Utensils, BookOpen } from 'lucide-react';
import { orpc } from './api.ts';
import { DinnerPage, DinnerStatus } from './Dinner.tsx';
import { AllergiesPage, MealPage, MealsHome, MealsSettingsPage, ThemesPage } from './pages.tsx';

function Status() {
  const q = useQuery(orpc.next.queryOptions());
  const next = q.data;
  return <>{next ? `${next.day}: ${next.theme ?? 'theme not chosen'}, ${next.headcount} for food` : 'No meals planned'}</>;
}

function useSidebar(): SidebarItem[] {
  const { can } = useCan();
  const items: SidebarItem[] = [
    { key: 'next', label: 'Next meal', to: '/meals', icon: CalendarDays, exact: true },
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
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'tomato', icon: Utensils, label: 'Meals', Status },
  routes: [
    { path: '/', component: MealsHome },
    { path: '/meeting/$meetingId', component: MealPage },
    { path: '/allergies', component: AllergiesPage },
    { path: '/themes', component: ThemesPage, permission: 'meals.manage' },
    { path: '/settings', component: MealsSettingsPage, permission: 'meals.manage' },
  ],
  sidebar: useSidebar,
  pageItems: { dinner: { Page: DinnerPage, Status: DinnerStatus } },
});
