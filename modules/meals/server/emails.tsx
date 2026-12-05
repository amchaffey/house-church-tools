import { defineEmail } from '@hct/kernel-sdk';
import { EmailButton, EmailShell, EmailText } from '@hct/kernel-sdk/email';
import { z } from 'zod';

const props = z.object({
  day: z.string(),
  theme: z.string().nullable(),
  host: z.string().nullable(),
  comingUrl: z.string(),
  cantUrl: z.string(),
  url: z.string(),
});

const body = (p: z.infer<typeof props>, opening: string, community: string, closing: string) => (
  <EmailShell communityName={community}>
    <EmailText>{opening}</EmailText>
    <EmailText>
      {p.day}
      {p.host ? ` at the ${p.host} home` : ''}
      {p.theme ? `. Theme: ${p.theme}` : ''}
    </EmailText>
    <EmailButton href={p.comingUrl}>Coming</EmailButton>
    <EmailButton href={p.cantUrl} variant="outline">
      Can't make it
    </EmailButton>
    <EmailText>
      {closing} <a href={p.url}>Open the dinner page</a>.
    </EmailText>
  </EmailShell>
);

export const rsvpEmail = defineEmail({
  key: 'meals.rsvp',
  name: 'Meal RSVP',
  trigger: 'Upcoming meeting with a meal',
  defaultTiming: 'Monday 9 AM before the meeting',
  subject: 'Are you coming on {day}?',
  opening: 'Hi {first_name}, will your household be at house church on {day}?',
  variables: ['first_name', 'day'],
  props,
  render: ({ props: p, opening, community }) => body(p, opening, community.name, 'You can change your answer any time before the meeting.'),
});

export const rsvpReminderEmail = defineEmail({
  key: 'meals.rsvp_reminder',
  name: 'Meal RSVP reminder',
  trigger: 'Households that have not answered',
  defaultTiming: 'Thursday 9 AM before the meeting',
  subject: 'Reminder: are you coming on {day}?',
  opening: 'Hi {first_name}, we have not heard from your household yet for {day}.',
  variables: ['first_name', 'day'],
  props,
  render: ({ props: p, opening, community }) => body(p, opening, community.name, 'It helps us plan the food.'),
});
