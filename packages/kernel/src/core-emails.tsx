import { EmailButton, EmailHeading, EmailNote, EmailShell, EmailText } from '@hct/kernel-sdk/email';
import { defineEmail } from '@hct/kernel-sdk';
import { z } from 'zod';

export const inviteEmail = defineEmail({
  key: 'identity.invite',
  name: 'Welcome invite',
  trigger: 'An admin invites you',
  subject: 'Welcome to {community_name}',
  opening: '{community_name} now keeps its schedules, meals and prayer in one place.',
  variables: ['first_name', 'community_name'],
  props: z.object({ url: z.string() }),
  render: ({ props, opening, community, recipient, appUrl }) => (
    <EmailShell communityName={community.name} preview={opening} appUrl={appUrl} why="An admin invited you.">
      <EmailHeading>Welcome, {recipient.name.split(' ')[0]}</EmailHeading>
      <EmailText>{opening}</EmailText>
      <EmailText>Your account is this email address, {recipient.email}.</EmailText>
      <EmailButton href={props.url}>Set up my account</EmailButton>
      <EmailNote>
        You can sign in with Google if this is your Google email, or set a password. This link works once, to set up your account.
        Questions? Reply to this email.
      </EmailNote>
    </EmailShell>
  ),
});

export const passwordResetEmail = defineEmail({
  key: 'identity.password_reset',
  name: 'Password reset',
  trigger: 'You select "Forgot password?"',
  subject: 'Reset your password',
  opening:
    'Hi {first_name}, someone asked to reset your password. Select the button to choose a new one. The link works once and expires in 1 hour.',
  variables: ['first_name'],
  props: z.object({ url: z.string() }),
  render: ({ props, opening, community, recipient, appUrl }) => (
    <EmailShell communityName={community.name} preview={opening} appUrl={appUrl} why="You asked to reset your password.">
      <EmailHeading>Reset your password</EmailHeading>
      <EmailText>{opening}</EmailText>
      <EmailText>The password for {recipient.email} will change when you choose a new one.</EmailText>
      <EmailButton href={props.url}>Choose a new password</EmailButton>
      <EmailNote>
        Did not ask for this? You can ignore this email, and your password will stay the same. If you sign in with Google, you do not need a
        password at all.
      </EmailNote>
    </EmailShell>
  ),
});

export const meetingCancelledEmail = defineEmail({
  key: 'meetings.cancelled',
  name: 'Meeting canceled',
  trigger: 'A coordinator cancels a meeting and confirms',
  subject: 'Meeting canceled: {date}',
  opening: 'Hi {first_name}, the meeting on {date} is canceled.',
  variables: ['first_name', 'community_name', 'date', 'note'],
  props: z.object({ meetingId: z.string(), startsAt: z.string(), note: z.string().optional() }),
  render: ({ props, opening, community, appUrl }) => (
    <EmailShell communityName={community.name} preview={opening} appUrl={appUrl} why={`You are a member of ${community.name}.`}>
      <EmailHeading>Meeting canceled</EmailHeading>
      <EmailText>{opening}</EmailText>
      {props.note ? <EmailText>{props.note}</EmailText> : null}
      <EmailNote>Anyone assigned to that night has been released from it. You do not need to do anything.</EmailNote>
    </EmailShell>
  ),
});

export const coreEmails = [inviteEmail, passwordResetEmail, meetingCancelledEmail];
