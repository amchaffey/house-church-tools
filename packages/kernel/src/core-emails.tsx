import { EmailButton, EmailShell, EmailText } from '@hct/kernel-sdk/email';
import { defineEmail } from '@hct/kernel-sdk';
import { z } from 'zod';

export const inviteEmail = defineEmail({
  key: 'identity.invite',
  name: 'Welcome invite',
  trigger: 'An admin invites you',
  subject: 'Welcome to {community_name}',
  opening: 'Hi {first_name}, you have been invited to {community_name}. Set up your account with Google or a password.',
  variables: ['first_name', 'community_name'],
  props: z.object({ url: z.string() }),
  render: ({ props, opening, community }) => (
    <EmailShell communityName={community.name} preview={opening}>
      <EmailText>{opening}</EmailText>
      <EmailButton href={props.url}>Set up my account</EmailButton>
      <EmailText>This link works once, to set up your account.</EmailText>
    </EmailShell>
  ),
});

export const passwordResetEmail = defineEmail({
  key: 'identity.password_reset',
  name: 'Password reset',
  trigger: 'You select "Forgot password?"',
  subject: 'Reset your password',
  opening: 'Hi {first_name}, select the button to choose a new password. The link works once and expires in 1 hour.',
  variables: ['first_name'],
  props: z.object({ url: z.string() }),
  render: ({ props, opening, community }) => (
    <EmailShell communityName={community.name} preview={opening}>
      <EmailText>{opening}</EmailText>
      <EmailButton href={props.url}>Choose a new password</EmailButton>
    </EmailShell>
  ),
});

export const meetingCancelledEmail = defineEmail({
  key: 'meetings.cancelled',
  name: 'Meeting cancelled',
  trigger: 'A coordinator cancels a meeting and confirms',
  subject: 'Meeting cancelled: {date}',
  opening: 'Hi {first_name}, the meeting on {date} is cancelled.',
  variables: ['first_name', 'community_name', 'date', 'note'],
  props: z.object({ meetingId: z.string(), startsAt: z.string(), note: z.string().optional() }),
  render: ({ props, opening, community }) => (
    <EmailShell communityName={community.name} preview={opening}>
      <EmailText>{opening}</EmailText>
      {props.note ? <EmailText>{props.note}</EmailText> : null}
    </EmailShell>
  ),
});

export const coreEmails = [inviteEmail, passwordResetEmail, meetingCancelledEmail];
