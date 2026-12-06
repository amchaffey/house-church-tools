import { defineEmail } from '@hct/kernel-sdk';
import { EmailButton, EmailShell, EmailText } from '@hct/kernel-sdk/email';
import { z } from 'zod';

const meetingProps = {
  meetingId: z.string(),
  meeting_title: z.string(),
  when: z.string(),
  place: z.string().default(''),
  path: z.string(),
};

const Muted = ({ children }: { children: React.ReactNode }) => (
  <p style={{ fontSize: 13, color: '#5F5F69', margin: '0 0 12px' }}>{children}</p>
);

export const inboxOpenEmail = defineEmail({
  key: 'agenda.inbox_open',
  name: 'Agenda: inbox open',
  trigger: 'When a meeting is scheduled',
  defaultTiming: 'When the meeting is scheduled',
  subject: 'Add your topics for {meeting_title}',
  opening: 'Hi {first_name}, the topic inbox is open for {meeting_title}. Add anything you would like the team to talk about.',
  variables: ['first_name', 'meeting_title'],
  props: z.object({ ...meetingProps, picksDue: z.string() }),
  render: ({ opening, props, community, appUrl }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <Muted>
        {props.when}
        {props.place ? ` · ${props.place}` : ''}. Top three due {props.picksDue}.
      </Muted>
      <EmailButton href={`${appUrl}${props.path}`}>Add a topic</EmailButton>
    </EmailShell>
  ),
});

export const pickThreeEmail = defineEmail({
  key: 'agenda.pick_three',
  name: 'Agenda: pick your top three',
  trigger: '14 days before the meeting; a second nudge 2 days before the top-three deadline to people who have not picked',
  defaultTiming: '14 days before; 2 days before the deadline',
  subject: 'Pick your top three for {meeting_title}',
  opening: 'Hi {first_name}, select the three topics you most want us to talk about at {meeting_title}.',
  variables: ['first_name', 'meeting_title'],
  props: z.object({ ...meetingProps, picksDue: z.string(), second: z.boolean().default(false) }),
  render: ({ opening, props, community, appUrl }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <Muted>Due {props.picksDue}.</Muted>
      <EmailButton href={`${appUrl}${props.path}?pick=1`}>Pick my top three</EmailButton>
    </EmailShell>
  ),
});

export const finalizeEmail = defineEmail({
  key: 'agenda.finalize',
  name: 'Agenda: finalize (shepherds)',
  trigger: 'At the top-three deadline, 9 AM, to shepherds',
  defaultTiming: 'Top-three deadline, 9 AM',
  subject: 'Finalize the agenda for {meeting_title}',
  opening: 'Hi {first_name}, the top-three deadline has arrived. It is time to set the agenda for {meeting_title}.',
  variables: ['first_name', 'meeting_title'],
  props: z.object({ ...meetingProps, picked: z.number(), invited: z.number() }),
  render: ({ opening, props, community, appUrl }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <Muted>
        {props.picked} of {props.invited} people picked.
      </Muted>
      <EmailButton href={`${appUrl}${props.path}/finalize`}>Finalize the agenda</EmailButton>
    </EmailShell>
  ),
});

export const readyEmail = defineEmail({
  key: 'agenda.ready',
  name: 'Agenda: agenda is ready',
  trigger: 'When the shepherds publish the agenda',
  defaultTiming: 'On Publish',
  subject: 'Agenda for {meeting_title}',
  opening: 'Hi {first_name}, the agenda for {meeting_title} is ready.',
  variables: ['first_name', 'meeting_title'],
  props: z.object({
    ...meetingProps,
    topics: z.array(z.object({ title: z.string(), minutes: z.number().nullable() })),
    cantMakeUrl: z.string(),
  }),
  render: ({ opening, props, community, appUrl }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <Muted>
        {props.when}
        {props.place ? ` · ${props.place}` : ''}
      </Muted>
      {props.topics.length ? (
        <ol style={{ fontSize: 15, lineHeight: '24px', paddingLeft: 20, margin: '0 0 16px' }}>
          {props.topics.map((t) => (
            <li key={t.title}>
              {t.title}
              {t.minutes ? ` (${t.minutes} min)` : ''}
            </li>
          ))}
        </ol>
      ) : null}
      <EmailButton href={`${appUrl}${props.path}`}>Open the agenda</EmailButton>
      <EmailButton href={props.cantMakeUrl} variant="outline">
        Can't make it
      </EmailButton>
    </EmailShell>
  ),
});

const ItemLine = z.object({ title: z.string(), people: z.string(), due: z.string().nullable() });

export const recapEmail = defineEmail({
  key: 'agenda.recap',
  name: 'Agenda: meeting recap',
  trigger: 'When the note taker finishes the meeting',
  defaultTiming: 'On Finish meeting',
  subject: 'Recap: {meeting_title}',
  opening: 'Hi {first_name}, here is what came out of {meeting_title}. The notes stay in the app.',
  variables: ['first_name', 'meeting_title'],
  props: z.object({ ...meetingProps, items: z.array(ItemLine) }),
  render: ({ opening, props, community, appUrl }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      {props.items.length ? (
        <ul style={{ fontSize: 15, lineHeight: '22px', paddingLeft: 20, margin: '0 0 16px' }}>
          {props.items.map((i) => (
            <li key={i.title + i.people}>
              <b>{i.title}</b>
              <br />
              <span style={{ color: '#5F5F69', fontSize: 13 }}>
                {i.people}
                {i.due ? ` · due ${i.due}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Muted>No new outbox items.</Muted>
      )}
      <EmailButton href={`${appUrl}/agenda/outbox`}>Open the outbox</EmailButton>
    </EmailShell>
  ),
});

const DigestItem = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  people: z.string(),
  due: z.string().nullable(),
  overdue: z.boolean(),
  latest: z.string().nullable(),
  doneUrl: z.string(),
  updateUrl: z.string(),
});

export const outboxEmail = defineEmail({
  key: 'agenda.outbox',
  name: 'Agenda: outbox digest',
  trigger: '3 days before an item is due, the day after it is overdue, and 5 days before the next meeting; at most one a week per person',
  defaultTiming: 'At most weekly, 9 AM',
  subject: '{count} outbox items need you',
  opening: 'Hi {first_name}, here are your open outbox items. Be ready to give a quick update.',
  variables: ['first_name', 'count'],
  props: z.object({
    count: z.number(),
    items: z.array(DigestItem),
    othersCount: z.number().default(0),
    nextMeeting: z.string().nullable(),
  }),
  render: ({ opening, props, community, appUrl }) => (
    <EmailShell communityName={community.name} footer="You get this because you are named on open outbox items.">
      <EmailText>{opening}</EmailText>
      {props.items.map((i) => (
        <div key={i.id} style={{ border: '1px solid #E7E7EA', borderRadius: 10, padding: 12, margin: '0 0 10px' }}>
          <div style={{ fontSize: 12, color: i.overdue ? '#B42318' : '#5F5F69' }}>
            {i.overdue ? 'Overdue · ' : ''}
            {i.kind}
            {i.due ? ` · due ${i.due}` : ''}
          </div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{i.title}</div>
          <div style={{ fontSize: 13, color: '#5F5F69' }}>{i.people}</div>
          {i.latest ? <div style={{ fontSize: 13, color: '#5F5F69' }}>Latest: {i.latest}</div> : null}
          <div style={{ marginTop: 8, fontSize: 14 }}>
            <a href={i.doneUrl} style={{ color: '#24508F', marginRight: 16 }}>
              Mark done
            </a>
            <a href={i.updateUrl} style={{ color: '#24508F' }}>
              Post an update
            </a>
          </div>
        </div>
      ))}
      {props.othersCount ? (
        <Muted>
          Plus {props.othersCount} more outbox {props.othersCount === 1 ? 'item' : 'items'} shared with others. Open the outbox to see{' '}
          {props.othersCount === 1 ? 'it' : 'them'}.
        </Muted>
      ) : null}
      <EmailButton href={`${appUrl}/agenda/outbox`}>Open your outbox</EmailButton>
    </EmailShell>
  ),
});

export const cantMakeEmail = defineEmail({
  key: 'agenda.cant_make',
  name: "Agenda: can't make it (shepherds)",
  trigger: "When an invitee selects Can't make it in the agenda email",
  defaultTiming: 'Right away',
  subject: "{who} can't make {meeting_title}",
  opening: "Hi {first_name}, {who} can't make {meeting_title}.",
  variables: ['first_name', 'who', 'meeting_title'],
  props: z.object({ ...meetingProps, who: z.string() }),
  render: ({ opening, props, community, appUrl }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <Muted>{props.when}</Muted>
      <EmailButton href={`${appUrl}${props.path}`}>Open the meeting</EmailButton>
    </EmailShell>
  ),
});

export const agendaEmails = [inboxOpenEmail, pickThreeEmail, finalizeEmail, readyEmail, recapEmail, outboxEmail, cantMakeEmail];
