import { defineModule } from '@hct/kernel-sdk';
import { AgendaSettings } from '../shared/index.ts';
import { calendarEvents } from './calendar.ts';
import { agendaEmails } from './emails.tsx';
import { reminders } from './jobs.ts';
import { router } from './router.ts';
import * as tables from './schema.ts';

export default defineModule({
  id: 'agenda',
  permissions: {
    'agenda.access': { label: 'Use Agenda (see meetings you are invited to)' },
    'agenda.lead': { label: 'Leader team: see every meeting, take notes, create outbox items' },
    'agenda.manage': { label: 'Shepherds: schedule, finalize and publish the agenda, edit any outbox item' },
  },
  db: tables,
  // The kernel has no module-declared groups yet: Shepherds (agenda.manage) must be created in Admin and granted;
  // Admins already hold everything.
  defaultGrants: { everyone: ['agenda.access'], leaders: ['agenda.lead'] },
  provides: { 'calendar.events': calendarEvents },
  api: router,
  jobs: [reminders],
  emails: agendaEmails,
  settings: AgendaSettings,
});
