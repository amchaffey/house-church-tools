import { evaluateCan, evaluateCanAny } from '@hct/contracts';
import type { CapabilityInput, CapabilityName, CapabilityOutput, SlotName, SlotProps } from '@hct/contracts';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { clientErrorInterceptor } from './errors.ts';
import type { AnyRouter, RouterClient } from '@orpc/server';
import { createTanstackQueryUtils } from '@orpc/tanstack-query';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, createContext, useContext, useMemo } from 'react';
import type { Me, RegisteredModuleUi } from './types.ts';

/* ---------- shell context (provided by apps/web) ---------- */

interface ShellValue {
  me: Me;
  moduleUis: RegisteredModuleUi[];
}
const ShellContext = createContext<ShellValue | null>(null);

export function ShellProvider(props: ShellValue & { children: ReactNode }) {
  const value = useMemo(() => ({ me: props.me, moduleUis: props.moduleUis }), [props.me, props.moduleUis]);
  return <ShellContext.Provider value={value}>{props.children}</ShellContext.Provider>;
}

function useShell() {
  const v = useContext(ShellContext);
  if (!v) throw new Error('Not inside the shell (no ShellProvider)');
  return v;
}

/** Every registered module UI (tile hue/icon/label, slots), e.g. to label a `profile.summary` section by its tool. */
export const useModuleUis = () => useShell().moduleUis;

/** The signed-in user, grants and available modules. */
export const useMe = () => useShell().me;

/**
 * Can the user do `permission`? Same rule as the server's `can()`: unscoped grant, or one matching `scope`.
 * This only hides controls; the server enforces.
 */
export function useCan() {
  const { me } = useShell();
  return useMemo(
    () => ({
      can: (permission: string, scope?: string) => evaluateCan(me.grants, permission, scope),
      canAny: (permission: string) => evaluateCanAny(me.grants, permission),
    }),
    [me.grants],
  );
}
export const usePermissions = () => useShell().me.grants;

/** Module ids the user can open (release + community switch + access). */
export const useAvailableModules = () => useShell().me.modules;

/* ---------- slots ---------- */

/**
 * Render every available module's contribution to a slot. Contributions from modules that are in
 * Develop/Test for non-developers, switched off for the house church, or that the user can't open, never render.
 * Props are the slot contract in @hct/contracts.
 */
export function Slot<N extends SlotName>(props: {
  name: N;
  props: SlotProps<N> /** render only these modules' contributions (module ids) */;
  only?: string[];
}) {
  const { me, moduleUis } = useShell();
  const available = new Set(me.modules.map((m) => m.id));
  const only = props.only ? new Set(props.only) : null;
  const items = moduleUis.filter((m) => available.has(m.id) && m.ui.slots?.[props.name] && (!only || only.has(m.id)));
  return (
    <>
      {items.map((m) => {
        const C = m.ui.slots?.[props.name] as React.ComponentType<SlotProps<N>>;
        return <C key={m.id} {...props.props} />;
      })}
    </>
  );
}
export const SlotHost = Slot;

/* ---------- capabilities ---------- */

let kernelPost: (path: string, body: unknown) => Promise<unknown> = async () => {
  throw new Error('kernel client not configured');
};
export function configureKernelFetch(fn: typeof kernelPost) {
  kernelPost = fn;
}

/**
 * Call a capability marked `client: true` in @hct/contracts. Multi-provider results come back concatenated.
 *   const q = useCapability('meeting.fragments', { meetingIds: [id] });
 */
export function useCapability<N extends CapabilityName>(name: N, input: CapabilityInput<N>, opts?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['capability', name, input],
    enabled: opts?.enabled ?? true,
    queryFn: () => kernelPost('/api/kernel/capability', { name, input }) as Promise<CapabilityOutput<N> | null>,
  });
}

/* ---------- per-module oRPC client ---------- */

let linkToken: string | null = null;
/** Set by the shell's /a/<token> page so module API calls carry the signed link. */
export const setLinkToken = (t: string | null) => {
  linkToken = t;
};

/**
 * Typed client for your module's router:
 *   import type { router } from '../server/router';
 *   export const { client, orpc } = createModuleApi<typeof router>('prayer');
 *   // client.list({...})   or   useQuery(orpc.list.queryOptions({ input: {...} }))
 */
export function createModuleApi<TRouter extends AnyRouter>(moduleId: string) {
  const link = new RPCLink({
    url: () => `${globalThis.location?.origin ?? 'http://localhost'}/api/${moduleId}`,
    headers: () => (linkToken ? { 'x-hct-link': linkToken, 'x-link-token': linkToken } : {}),
    clientInterceptors: [clientErrorInterceptor(moduleId) as never],
  });
  const client = createORPCClient<RouterClient<TRouter>>(link);
  return { client, orpc: createTanstackQueryUtils(client) };
}

/* ---------- kernel account actions a module may offer ---------- */

type KernelAccountsClient = { accounts: { invite(input: { personId: string }): Promise<{ sent: true }> } };
let kernelAccounts: KernelAccountsClient | null = null;

/**
 * Email one person the welcome invite (sign-in setup link). Only house church admins may: the kernel refuses everyone
 * else, so show the control behind `useCan().can('admin.manage')`.
 */
export function sendWelcomeInvite(personId: string): Promise<{ sent: true }> {
  kernelAccounts ??= createORPCClient(
    new RPCLink({
      url: () => `${globalThis.location?.origin ?? 'http://localhost'}/api/kernel`,
      clientInterceptors: [clientErrorInterceptor('kernel') as never],
    }),
  ) as unknown as KernelAccountsClient;
  return kernelAccounts.accounts.invite({ personId });
}
