import { EmailButton, EmailShell, EmailText } from '@hct/kernel-sdk/email';
import { defineEmail } from '@hct/kernel-sdk';
import { z } from 'zod';

export const digestEmail = defineEmail({
  key: 'hello.digest',
  name: 'Hello digest',
  trigger: 'Once a day when there are new greetings',
  subject: 'New greetings for {first_name}',
  opening: 'Hi {first_name}, people have been saying hello.',
  variables: ['first_name'],
  props: z.object({ url: z.string() }),
  render: ({ opening, props, community }) => (
    <EmailShell communityName={community.name}>
      <EmailText>{opening}</EmailText>
      <EmailButton href={props.url}>Open Hello</EmailButton>
    </EmailShell>
  ),
});
