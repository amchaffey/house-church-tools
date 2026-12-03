import { defineEmail } from '@hct/kernel-sdk';
import { EmailButton, EmailShell, EmailText } from '@hct/kernel-sdk/email';
import { z } from 'zod';

const DateLink = z.object({ label: z.string(), url: z.string() });

export const availabilityRequestEmail = defineEmail({
  key: 'scheduling.availability_request',
  name: 'Availability request',
  trigger: 'A coordinator selects Ask for availability',
  defaultTiming: 'On click',
  subject: '{schedule}: when can you serve?',
  opening: 'Hi {first_name}, we are planning {schedule}. Please tell us which meetings you can not make.',
  variables: ['first_name', 'schedule'],
  props: z.object({ schedule: z.string(), replyBy: z.string().nullable(), dates: z.array(DateLink), url: z.string() }),
  render: ({ props, opening, community }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      {props.replyBy ? <EmailText>Please reply by {props.replyBy}.</EmailText> : null}
      {props.dates.map((d) => (
        <EmailText key={d.url}>
          {d.label} - <a href={d.url}>I can not</a>
        </EmailText>
      ))}
      <EmailButton href={props.url}>Reply for all dates</EmailButton>
    </EmailShell>
  ),
});

export const assignmentsEmail = defineEmail({
  key: 'scheduling.assignments',
  name: 'Your assignments',
  trigger: 'A coordinator publishes a schedule',
  defaultTiming: 'On publish',
  subject: 'Your {schedule} dates',
  opening: 'Hi {first_name}, here are your {schedule} dates.',
  variables: ['first_name', 'schedule'],
  props: z.object({
    schedule: z.string(),
    dates: z.array(z.object({ label: z.string(), detail: z.string().nullable(), cantUrl: z.string() })),
    removed: z.array(z.string()).default([]),
    url: z.string(),
  }),
  render: ({ props, opening, community }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      {props.removed.length ? <EmailText>You are no longer scheduled on: {props.removed.join(', ')}.</EmailText> : null}
      {props.dates.map((d) => (
        <EmailText key={d.cantUrl}>
          {d.label}
          {d.detail ? ` (${d.detail})` : ''} - <a href={d.cantUrl}>Can not make it</a>
        </EmailText>
      ))}
      <EmailButton href={props.url}>Open My assignments</EmailButton>
    </EmailShell>
  ),
});

export const cantMakeItEmail = defineEmail({
  key: 'scheduling.cant_make_it',
  name: 'Can not make it',
  trigger: 'An assignee selects Can not make it',
  defaultTiming: 'Immediately',
  subject: '{who} can not make {date}',
  opening: '{who} can not make {schedule} on {date}. The slot is open again.',
  variables: ['first_name', 'who', 'schedule', 'date'],
  props: z.object({ who: z.string(), schedule: z.string(), date: z.string(), url: z.string() }),
  render: ({ props, opening, community }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <EmailButton href={props.url}>Open the board</EmailButton>
    </EmailShell>
  ),
});
