/**
 * The shared email look (design system section 6, mockups/emails.html): a 600px column, white card on #F4F4F5,
 * system fonts, no images, no tracking, one sapphire main button. Every template builds on these parts so one
 * change restyles every email. Sensitive data never goes in an email.
 *
 *   <EmailShell communityName={community.name} appUrl={appUrl} why="You are on the Childcare roster." preview={opening}>
 *     <EmailHeading>Your childcare nights</EmailHeading>
 *     <EmailText>{opening}</EmailText>
 *     <EmailMeetingBox heading="Friday, December 4 · 6:30 PM" rows={[['Teaching', 'Romans 8:1-17']]} />
 *     <EmailButtons primary={{ href, label: "I'm coming" }} secondary={{ href: href2, label: "Can't make it" }} />
 *     <EmailNote>Small print.</EmailNote>
 *   </EmailShell>
 */
import { Body, Button, Column, Container, Head, Html, Link, Preview, Row, Section, Text } from '@react-email/components';
import type { CSSProperties, ReactNode } from 'react';

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
export const EMAIL_COLORS = {
  ink: '#18181B',
  muted: '#5F5F69',
  line: '#E7E7EA',
  hairline: '#F0F0F2',
  canvas: '#F4F4F5',
  ground: '#FAFAF9',
  primary: '#24508F',
};

const css = `
  @media (max-width:520px){
    .hct-col{display:block!important;width:100%!important;padding:0 0 10px 0!important}
    .hct-in{padding:20px 16px!important}
  }
`;

export function EmailShell(props: {
  preview?: string;
  communityName: string;
  children: ReactNode;
  /** Why this person got the email ("You are on the Childcare roster."). Falls back to a generic line. */
  why?: ReactNode;
  /** Adds "Open the app" and "Your account" links to the footer. */
  appUrl?: string;
  /** Small line under the links, e.g. "Joy of Being House Church · Fridays 6:30 PM". Defaults to the community name. */
  tagline?: string;
  /** Replaces the whole footer text (kept for older templates). */
  footer?: ReactNode;
}) {
  const link: CSSProperties = { color: EMAIL_COLORS.muted };
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light" />
        <style>{css}</style>
      </Head>
      {props.preview ? <Preview>{props.preview}</Preview> : null}
      <Body style={{ background: EMAIL_COLORS.canvas, margin: 0, padding: '24px 0', fontFamily: FONT, color: EMAIL_COLORS.ink }}>
        <Container style={{ maxWidth: 600, width: '100%', margin: '0 auto' }}>
          <Section style={{ background: '#fff', border: `1px solid ${EMAIL_COLORS.line}`, borderRadius: 8, overflow: 'hidden' }}>
            <Section className="hct-in" style={{ padding: 24 }}>
              <Row style={{ marginBottom: 14 }}>
                <Column style={{ width: 26, verticalAlign: 'middle' }}>
                  <div style={{ width: 18, height: 18, borderRadius: 5, background: EMAIL_COLORS.primary }} />
                </Column>
                <Column style={{ verticalAlign: 'middle' }}>
                  <Text style={{ fontSize: 13, color: EMAIL_COLORS.muted, margin: 0 }}>{props.communityName}</Text>
                </Column>
              </Row>
              {props.children}
            </Section>
            <Section
              style={{
                background: EMAIL_COLORS.ground,
                padding: '16px 24px',
                borderTop: `1px solid ${EMAIL_COLORS.line}`,
                fontSize: 13,
                lineHeight: '20px',
                color: EMAIL_COLORS.muted,
              }}
            >
              <Text style={{ fontSize: 13, lineHeight: '20px', color: EMAIL_COLORS.muted, margin: 0 }}>
                {props.footer ?? props.why ?? `You are receiving this because you are part of ${props.communityName}.`}
              </Text>
              {props.appUrl ? (
                <Text style={{ fontSize: 13, lineHeight: '20px', color: EMAIL_COLORS.muted, margin: '4px 0 0' }}>
                  <Link href={props.appUrl} style={link}>
                    Open the app
                  </Link>
                  {' · '}
                  <Link href={`${props.appUrl.replace(/\/$/, '')}/account`} style={link}>
                    Your account
                  </Link>
                </Text>
              ) : null}
              <Text style={{ fontSize: 13, lineHeight: '20px', color: EMAIL_COLORS.muted, margin: '4px 0 0' }}>
                {props.tagline ?? `${props.communityName} House Church`}
              </Text>
            </Section>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export function EmailHeading(props: { children: ReactNode }) {
  return (
    <Text
      style={{ fontSize: 22, lineHeight: '29px', fontWeight: 700, letterSpacing: '-0.01em', margin: '0 0 10px', color: EMAIL_COLORS.ink }}
    >
      {props.children}
    </Text>
  );
}

export function EmailText(props: { children: ReactNode }) {
  return <Text style={{ fontSize: 16, lineHeight: '25px', margin: '0 0 14px' }}>{props.children}</Text>;
}

/** Small muted print under the buttons. */
export function EmailNote(props: { children: ReactNode }) {
  return <Text style={{ fontSize: 14, lineHeight: '21px', color: EMAIL_COLORS.muted, margin: '0 0 14px' }}>{props.children}</Text>;
}

export function EmailLink(props: { href: string; children: ReactNode }) {
  return (
    <Link href={props.href} style={{ color: EMAIL_COLORS.primary }}>
      {props.children}
    </Link>
  );
}

const buttonStyle = (outline: boolean): CSSProperties => ({
  display: 'block',
  textAlign: 'center',
  boxSizing: 'border-box',
  width: '100%',
  padding: '13px 16px',
  borderRadius: 6,
  fontSize: 16,
  lineHeight: '20px',
  fontWeight: 600,
  textDecoration: 'none',
  background: outline ? '#fff' : EMAIL_COLORS.primary,
  color: outline ? EMAIL_COLORS.primary : '#fff',
  border: `2px solid ${EMAIL_COLORS.primary}`,
});

/** Full-width sapphire main button (or outlined with `variant="outline"`). One main button per email. */
export function EmailButton(props: { href: string; children: ReactNode; variant?: 'primary' | 'outline' }) {
  return (
    <Section style={{ margin: '0 0 16px' }}>
      <Button href={props.href} style={buttonStyle(props.variant === 'outline')}>
        {props.children}
      </Button>
    </Section>
  );
}

/** Two answers side by side on desktop, stacked on phones ("I'm coming" / "Can't make it"). */
export function EmailButtons(props: { primary: { href: string; label: string }; secondary: { href: string; label: string } }) {
  return (
    <Section style={{ margin: '0 0 16px' }}>
      <Row>
        <Column className="hct-col" style={{ width: '50%', paddingRight: 5 }}>
          <Button href={props.primary.href} style={buttonStyle(false)}>
            {props.primary.label}
          </Button>
        </Column>
        <Column className="hct-col" style={{ width: '50%', paddingLeft: 5 }}>
          <Button href={props.secondary.href} style={buttonStyle(true)}>
            {props.secondary.label}
          </Button>
        </Column>
      </Row>
    </Section>
  );
}

/** Light gray header row (the date) then label/value rows: the meeting details box. */
export function EmailMeetingBox(props: { heading: ReactNode; rows: [label: string, value: ReactNode][] }) {
  return (
    <Section style={{ border: `1px solid ${EMAIL_COLORS.line}`, borderRadius: 8, margin: '0 0 16px', overflow: 'hidden' }}>
      <Row>
        <Column style={{ background: EMAIL_COLORS.canvas, padding: '10px 14px', fontWeight: 600, fontSize: 15 }}>{props.heading}</Column>
      </Row>
      {props.rows.map(([label, value]) => (
        <Row key={label} style={{ borderTop: `1px solid ${EMAIL_COLORS.hairline}` }}>
          <Column style={{ width: 96, padding: '9px 0 9px 14px', color: EMAIL_COLORS.muted, fontSize: 14, verticalAlign: 'top' }}>
            {label}
          </Column>
          <Column style={{ padding: '9px 14px 9px 10px', fontSize: 15, verticalAlign: 'top' }}>{value}</Column>
        </Row>
      ))}
    </Section>
  );
}

/** Plain two-column list (date, detail) such as "your childcare nights". */
export function EmailRows(props: { rows: [first: ReactNode, second: ReactNode][] }) {
  return (
    <Section style={{ margin: '0 0 16px' }}>
      {props.rows.map(([a, b], i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static rows
        <Row key={i} style={{ borderTop: `1px solid ${EMAIL_COLORS.hairline}` }}>
          <Column style={{ width: '1%', whiteSpace: 'nowrap', padding: '8px 12px 8px 6px', fontWeight: 600, fontSize: 15 }}>{a}</Column>
          <Column style={{ padding: '8px 6px', fontSize: 15 }}>{b}</Column>
        </Row>
      ))}
    </Section>
  );
}
