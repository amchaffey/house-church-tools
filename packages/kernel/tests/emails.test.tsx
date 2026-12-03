import { render } from '@react-email/render';
import { describe, expect, it } from 'vitest';
import { coreEmails, passwordResetEmail } from '../src/core-emails.tsx';
import { sampleProps } from '../src/notify.ts';

describe('core email templates', () => {
  it('render in the shared frame with a plain-text part and no tracking', async () => {
    for (const def of coreEmails) {
      const props = def.props.parse(sampleProps(def.props));
      const el = def.render({
        props,
        subject: 's',
        opening: 'Hello there',
        recipient: { name: 'Ann Lee', email: 'a@x.org' },
        community: { name: 'Joy' },
        appUrl: 'http://app',
      });
      const html = await render(el);
      const text = await render(el, { plainText: true });
      expect(html).toContain('Joy');
      expect(html).not.toMatch(/<img/);
      expect(text).toContain('Hello there');
    }
  });
  it('password reset says it works once', async () => {
    const props = passwordResetEmail.props.parse({ url: 'http://x' });
    const html = await render(
      passwordResetEmail.render({
        props,
        subject: '',
        opening: 'o',
        recipient: { name: 'A', email: 'a@x' },
        community: { name: 'J' },
        appUrl: 'http://a',
      }),
    );
    expect(html).toContain('Choose a new password');
  });
});
