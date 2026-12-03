import { defineModuleUi, useCan, useQuery } from '@hct/kernel-sdk/client';
import { Link, useMutation, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, type SidebarItem } from '@hct/ui';
import { Apple, CalendarDays, Settings, Utensils, BookOpen } from 'lucide-react';
import { client, orpc } from './api.ts';
import { RsvpLinkPage } from './link.tsx';
import { AllergiesPage, MealPage, MealsSettingsPage, MonthPage, ThemesPage } from './pages.tsx';

function Status() {
  const q = useQuery(orpc.month.queryOptions({ input: {} }));
  const next = q.data?.[0];
  return <>{next ? `${next.day}: ${next.theme ?? 'theme not chosen'}, ${next.headcount} for food` : 'No meals planned'}</>;
}

/** RSVP control on the dashboard meeting card. */
function RsvpSlot({ meeting }: { meeting: { id: string } }) {
  const qc = useQueryClient();
  const q = useQuery(orpc.rsvp.mine.queryOptions({ input: { meetingId: meeting.id } }));
  const meal = useQuery({ ...orpc.meal.queryOptions({ input: { meetingId: meeting.id } }), enabled: q.data?.hasMeal === true });
  const set = useMutation({
    mutationFn: (answer: 'yes' | 'no') =>
      client.rsvp.set({
        meetingId: meeting.id,
        answer,
        ...((meal.data?.rsvp?.answer === 'yes' ? meal.data.rsvp : meal.data?.defaults) ?? {
          adults: 1,
          kids3Up: 0,
          kidsUnder3: 0,
          guests: 0,
        }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: orpc.rsvp.mine.key() }),
  });
  if (!q.data?.hasMeal || !q.data.hasHousehold) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={q.data.answer === 'yes' ? 'default' : 'outline'} onClick={() => set.mutate('yes')}>
        Coming
      </Button>
      <Button size="sm" variant={q.data.answer === 'no' ? 'default' : 'outline'} onClick={() => set.mutate('no')}>
        Can't make it
      </Button>
      <Link to={`/meals/meeting/${meeting.id}`} className="text-[14px] text-primary">
        Meal page
      </Link>
    </div>
  );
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
  slots: { 'meeting.actions': RsvpSlot },
  linkPages: { rsvp: RsvpLinkPage },
});
