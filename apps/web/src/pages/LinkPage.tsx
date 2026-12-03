import { setLinkToken } from '@hct/kernel-sdk/client';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useEffect } from 'react';
import { kernel } from '../lib.ts';
import { moduleUis } from '../modules.ts';
import { Button, LandingFrame } from '@hct/ui';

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
  if (q.isPending) return <LandingFrame>Loading…</LandingFrame>;
  if (q.isError || !q.data)
    return (
      <LandingFrame>
        <h1 className="text-[20px]">This link is not valid</h1>
        <Button asChild>
          <Link to="/">Open the app</Link>
        </Button>
      </LandingFrame>
    );
  const link = q.data;
  const Page = moduleUis.find((m) => m.id === link.module)?.ui.linkPages?.[link.action];
  if (!link.available || !Page)
    return (
      <LandingFrame communityName={link.communityName}>
        <h1 className="text-[20px]">Not available to you</h1>
        <Button asChild>
          <Link to="/">Open the app</Link>
        </Button>
      </LandingFrame>
    );
  return <Page token={token} link={link} communityName={link.communityName} />;
}
