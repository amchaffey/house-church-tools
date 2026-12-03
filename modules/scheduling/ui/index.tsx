import { defineModuleUi } from '@hct/kernel-sdk/client';
import { CalendarDays } from 'lucide-react';
export default defineModuleUi({ tile: { hue: 'brick', icon: CalendarDays, label: 'Scheduling' }, routes: [{ path: '/', component: () => null }] });
