import { defineEmail } from '@hct/kernel-sdk';
import { EmailButton, EmailShell, EmailText } from '@hct/kernel-sdk/email';
import { z } from 'zod';

const link = { color: '#24508F', textDecoration: 'underline' } as const;

export const ReminderProps = z.object({
  /** Fills the subject placeholder: "Pray for Sarah, Mark and the Lees" */
  subjectLine: z.string(),
  people: z.array(
    z.object({
      name: z.string(),
      household: z.string().nullable(),
      path: z.string(),
      requests: z.array(z.object({ body: z.string(), ago: z.string() })),
      /** Only non-sensitive sections ever get here. */
      sections: z.array(z.object({ title: z.string(), items: z.array(z.object({ label: z.string(), text: z.string() })) })),
    }),
  ),
  settingsPath: z.string(),
  pauseUrl: z.string(),
});
export type ReminderProps = z.infer<typeof ReminderProps>;
type PersonProps = ReminderProps['people'][number];

export function RequestLine(props: { body: string; ago: string }) {
  return (
    <p style={{ fontSize: 15, lineHeight: '22px', margin: '0 0 8px' }}>
      {props.body} <span style={{ color: '#5F5F69', fontSize: 13, whiteSpace: 'nowrap' }}>({props.ago})</span>
    </p>
  );
}

export function SummarySection(props: { title: string; items: { label: string; text: string }[] }) {
  return (
    <div style={{ background: '#F4F4F5', borderRadius: 8, padding: '8px 12px', margin: '0 0 8px' }}>
      <p style={{ fontSize: 12, fontWeight: 600, color: '#5F5F69', margin: '0 0 2px', textTransform: 'uppercase' }}>{props.title}</p>
      {props.items.map((i) => (
        <p key={`${i.label}:${i.text}`} style={{ fontSize: 14, lineHeight: '20px', margin: 0 }}>
          {i.label ? <span style={{ color: '#5F5F69' }}>{i.label}: </span> : null}
          {i.text}
        </p>
      ))}
    </div>
  );
}

export function PersonBlock(props: { person: PersonProps; appUrl: string }) {
  const p = props.person;
  return (
    <div style={{ borderTop: '1px solid #E7E7EA', padding: '16px 0 8px' }}>
      <p style={{ fontSize: 17, fontWeight: 600, margin: '0 0 8px' }}>
        {p.name}
        {p.household ? <span style={{ fontWeight: 400, color: '#5F5F69', fontSize: 14 }}> · {p.household}</span> : null}
      </p>
      {p.requests.length ? (
        p.requests.map((r) => <RequestLine key={`${r.ago}:${r.body}`} body={r.body} ago={r.ago} />)
      ) : (
        <p style={{ fontSize: 14, color: '#5F5F69', margin: '0 0 8px' }}>No open requests.</p>
      )}
      {p.sections.map((s) => (
        <SummarySection key={s.title} title={s.title} items={s.items} />
      ))}
      <EmailButton href={`${props.appUrl.replace(/\/$/, '')}${p.path}`} variant="outline">
        Open prayer page
      </EmailButton>
    </div>
  );
}

export const reminderEmail = defineEmail({
  key: 'prayer.reminder',
  name: 'Prayer reminder',
  trigger: "Each person's own prayer schedule",
  defaultTiming: 'Per person',
  subject: '{subjectLine}',
  opening: 'Hi {first_name}, here are the people on your prayer list today.',
  variables: ['first_name', 'subjectLine'],
  props: ReminderProps,
  render: ({ props, opening, community, appUrl, subject }) => {
    const base = appUrl.replace(/\/$/, '');
    return (
      <EmailShell
        communityName={community.name}
        preview={subject}
        footer={
          <>
            <a href={`${base}${props.settingsPath}`} style={link}>
              Change schedule
            </a>
            {' · '}
            <a href={props.pauseUrl} style={link}>
              Pause reminders
            </a>
          </>
        }
      >
        <EmailText>{opening}</EmailText>
        {props.people.map((p) => (
          <PersonBlock key={p.path} person={p} appUrl={appUrl} />
        ))}
      </EmailShell>
    );
  },
});
