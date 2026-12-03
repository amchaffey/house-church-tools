import { setLinkToken } from '@hct/kernel-sdk/client';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect } from 'react';
import { kernel } from '../lib.ts';
import { moduleUis } from '../modules.ts';
import { AuthCard } from './AuthCard.tsx';

/**
 * Signed email link landing page (/a/<token>). Opening it (GET) changes nothing: it verifies the link and
 * renders the module's `linkPages[action]` component, which confirms and POSTs to the module's API.
 */
export function LinkPage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const q = useQuery({ queryKey: ['link', token], queryFn: () => kernel.link.peek({ token }), retry: false });
  useEffect(() => {
    setLinkToken(token);
    return () => setLinkToken(null);
  }, [token]);
  if (q.isPending) return <AuthCard title="One moment">Loading…</AuthCard>;
  if (q.isError || !q.data)
    return (
      <AuthCard title="Link not valid">
        <p>
          This link is not valid.{' '}
          <Link to="/" className="text-primary">
            Open the app
          </Link>
          .
        </p>
      </AuthCard>
    );
  const link = q.data;
  const Page = moduleUis.find((m) => m.id === link.module)?.ui.linkPages?.[link.action];
  if (!link.available || !Page)
    return (
      <AuthCard title="Not available">
        <p>
          Not available to you.{' '}
          <Link to="/" className="text-primary">
            Open the app
          </Link>
          .
        </p>
      </AuthCard>
    );
  return <Page token={token} link={link} />;
}
