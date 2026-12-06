import { clientErrorInterceptor, configureKernelFetch } from '@hct/kernel-sdk/client';
import type { KernelRouter } from '@hct/kernel';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { RouterClient } from '@orpc/server';
import { createAuthClient } from 'better-auth/react';

export const kernel = createORPCClient<RouterClient<KernelRouter>>(
  new RPCLink({ url: () => `${window.location.origin}/api/kernel`, clientInterceptors: [clientErrorInterceptor('kernel') as never] }),
);
export const authClient = createAuthClient({ baseURL: typeof window === 'undefined' ? undefined : window.location.origin });

// useCapability posts through the kernel's `capability` procedure
configureKernelFetch(async (_path, body) => kernel.capability(body as { name: string; input: unknown }));
