import { Body, Button, Container, Head, Html, Preview, Section, Text } from '@react-email/components';
import type { ReactNode } from 'react';

/**
 * Minimal email frame (600px column, white card on #F4F4F5, system fonts, no images, no tracking).
 * The real template look is built later; keep using these components so one change restyles every email.
 */
export function EmailShell(props: { preview?: string; communityName: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <Html lang="en">
      <Head />
      {props.preview ? <Preview>{props.preview}</Preview> : null}
      <Body
        style={{
          background: '#F4F4F5',
          margin: 0,
          padding: '24px 0',
          fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
          color: '#18181B',
        }}
      >
        <Container style={{ maxWidth: 600, margin: '0 auto' }}>
          <Text style={{ fontSize: 13, color: '#5F5F69', margin: '0 0 12px 8px' }}>{props.communityName}</Text>
          <Section style={{ background: '#fff', border: '1px solid #E7E7EA', borderRadius: 12, padding: 24 }}>{props.children}</Section>
          <Text style={{ fontSize: 12, color: '#5F5F69', margin: '12px 8px' }}>
            {props.footer ?? `You are receiving this because you are part of ${props.communityName}.`}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export function EmailText(props: { children: ReactNode }) {
  return <Text style={{ fontSize: 15, lineHeight: '22px', margin: '0 0 16px' }}>{props.children}</Text>;
}

/** Full-width sapphire main button (or outlined with `variant="outline"`). */
export function EmailButton(props: { href: string; children: ReactNode; variant?: 'primary' | 'outline' }) {
  const outline = props.variant === 'outline';
  return (
    <Button
      href={props.href}
      style={{
        display: 'block',
        textAlign: 'center',
        boxSizing: 'border-box',
        width: '100%',
        padding: '14px 16px',
        borderRadius: 8,
        fontSize: 15,
        fontWeight: 600,
        textDecoration: 'none',
        background: outline ? '#fff' : '#24508F',
        color: outline ? '#24508F' : '#fff',
        border: outline ? '1px solid #24508F' : 'none',
        marginBottom: 8,
      }}
    >
      {props.children}
    </Button>
  );
}
