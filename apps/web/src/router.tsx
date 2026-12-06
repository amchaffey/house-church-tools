import { reservedSlugs } from '@hct/contracts';
import { ShellProvider, setLinkToken, useMe, type RegisteredModuleUi } from '@hct/kernel-sdk/client';
import { AppTopBar, ToolLayout, Toaster, UiProvider, type SidebarItem, type UiLinkProps } from '@hct/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, createRootRoute, createRoute, createRouter, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { CalendarCheck, Flag, KeyRound, Shield, Code } from 'lucide-react';
import { type ComponentType, useEffect } from 'react';
import { coreRoutes } from './core-routes.tsx';
import { kernel, authClient } from './lib.ts';
import { moduleUis } from './modules.ts';
import { Dashboard } from './pages/Dashboard.tsx';
import { Developer } from './pages/Developer.tsx';
import { ForgotPassword, ResetPassword } from './pages/Password.tsx';
import { InviteAccept } from './pages/InviteAccept.tsx';
import { HouseChurchPage, NoPage } from './page/HouseChurchPage.tsx';
import { PageBubble } from './page/PageBubble.tsx';
import { LinkPage } from './pages/LinkPage.tsx';
import { NotAvailable } from './pages/NotAvailable.tsx';
import { SignIn } from './pages/SignIn.tsx';
import { FeedbackProvider, useFeedback } from './feedback/FeedbackProvider.tsx';
import { HelpButton } from './help-ui/HelpButton.tsx';
import { HelpProvider } from './help-ui/HelpProvider.tsx';
import { HelpArticlePage, HelpCenter } from './help-ui/HelpCenter.tsx';
import { safeNext } from './page/util.ts';
import { PAGE_TOOL } from './page/PageTool.tsx';

/** First path segments the app owns: built-in pages plus every module id. A static route always wins; this catches e.g. /songbook/nothing-here. */
const reserved = reservedSlugs(moduleUis.map((m) => m.id));
const slugOf = () => (useParams({ strict: false }) as { slug: string }).slug;
const PageRoute = () => (reserved.has(slugOf()) ? <NoPage /> : <HouseChurchPage />);
const BubbleRoute = () => (reserved.has(slugOf()) ? <NoPage /> : <PageBubble />);

const RouterLink = ({ to, ...rest }: UiLinkProps) => <Link to={to} {...rest} />;

function Root() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (
    <UiProvider Link={RouterLink} currentPath={path}>
      <FeedbackProvider>
        <HelpProvider>
          <Outlet />
        </HelpProvider>
      </FeedbackProvider>
      <Toaster />
    </UiProvider>
  );
}
const rootRoute = createRootRoute({ component: Root, notFoundComponent: NotAvailable });

/* ---------- public pages (plain background, no shell) ---------- */
const publicRoutes = [
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/sign-in',
    component: SignIn,
    // where to go after signing in (this site only)
    validateSearch: (s: Record<string, unknown>): { next?: string } => ({ next: safeNext(s.next) }),
  }),
  // the house church page: public. Only the page itself has the glass; its bubbles use the plain background.
  createRoute({ getParentRoute: () => rootRoute, path: '/$slug', component: PageRoute }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/$slug/$itemId',
    component: BubbleRoute,
    validateSearch: (s: Record<string, unknown>): { t?: string; answer?: string } => ({
      t: typeof s.t === 'string' ? s.t : undefined,
      // an email button's answer (a tool reads it from the address; only the signed link `t` is removed)
      answer: typeof s.answer === 'string' ? s.answer : undefined,
    }),
  }),
  // Help center: open to visitors too (they see only the articles marked for anyone).
  createRoute({ getParentRoute: () => rootRoute, path: '/help', component: HelpCenter }),
  createRoute({ getParentRoute: () => rootRoute, path: '/help/$module/$slug', component: HelpArticlePage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/forgot-password', component: ForgotPassword }),
  createRoute({ getParentRoute: () => rootRoute, path: '/reset-password', component: ResetPassword }),
  createRoute({ getParentRoute: () => rootRoute, path: '/invite/$token', component: InviteAccept }),
  createRoute({ getParentRoute: () => rootRoute, path: '/a/$token', component: LinkPage }),
];

/* ---------- signed-in shell ---------- */
function Shell() {
  const navigate = useNavigate();
  const { canReport, openFeedback } = useFeedback();
  const q = useQuery({ queryKey: ['me'], queryFn: () => kernel.me(), retry: false });
  const path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    setLinkToken(null);
    if (q.isError) navigate({ to: '/sign-in' });
  }, [q.isError, navigate]);
  if (q.isPending || !q.data) return <div className="p-8 text-muted-foreground">Loading…</div>;
  const me = q.data;
  const seg = path.split('/')[1] ?? '';
  const current = moduleUis.find((m) => m.id === seg);
  const core =
    seg === 'admin'
      ? { hue: 'stone', icon: Shield, label: 'Admin' }
      : seg === 'page'
        ? PAGE_TOOL
        : seg === 'developer'
          ? { hue: 'stone', icon: Code, label: 'Developer' }
          : undefined;
  return (
    <ShellProvider me={me} moduleUis={moduleUis}>
      <div className="flex min-h-screen flex-col">
        <AppTopBar
          communityName={me.user.communityName ?? undefined}
          tool={current ? { hue: current.ui.tile.hue, icon: current.ui.tile.icon, label: current.ui.tile.label } : core}
          extraItems={[
            // Shown only when the Scheduling module is available to this person.
            ...(me.modules.some((m) => m.id === 'scheduling')
              ? [{ key: 'schedule', label: 'My schedule', to: '/scheduling/assignments', icon: CalendarCheck }]
              : []),
            { key: 'account', label: 'Password and sign-in', to: '/account', icon: KeyRound },
            ...(canReport ? [{ key: 'report', label: 'Report a problem', onSelect: () => openFeedback('bug'), icon: Flag }] : []),
          ]}
          actions={<HelpButton />}
          user={{ id: me.user.id, name: me.user.name, email: me.user.email, isDeveloper: me.user.isDeveloper }}
          onSignOut={async () => {
            await authClient.signOut();
            window.location.assign('/sign-in');
          }}
        />
        <Outlet />
      </div>
    </ShellProvider>
  );
}
const shellRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shell', component: Shell });

const dashboardRoute = createRoute({ getParentRoute: () => shellRoute, path: '/', component: Dashboard });
const developerRoute = createRoute({ getParentRoute: () => shellRoute, path: '/developer', component: Developer });
const notAvailableRoute = createRoute({ getParentRoute: () => shellRoute, path: '/not-available', component: NotAvailable });
const coreRouteObjs = coreRoutes.map((r) =>
  createRoute({ getParentRoute: () => shellRoute, path: r.path, component: r.component as () => React.ReactNode }),
);

/* ---------- module routes: /<module-id>/... ---------- */
function moduleFrame(m: RegisteredModuleUi): ComponentType {
  return function ModuleFrame() {
    const me = useMe();
    const available = me.modules.some((x) => x.id === m.id);
    const sidebar = m.ui.sidebar;
    const items: SidebarItem[] = typeof sidebar === 'function' ? sidebar() : (sidebar ?? []);
    if (!available) return <NotAvailable />;
    return (
      <ToolLayout toolName={m.ui.tile.label} hue={m.ui.tile.hue} items={items}>
        <Outlet />
      </ToolLayout>
    );
  };
}

const moduleTrees = moduleUis.map((m) => {
  const parent = createRoute({ getParentRoute: () => shellRoute, path: `/${m.id}`, component: moduleFrame(m) as () => React.ReactNode });
  const children = m.ui.routes.map((r) => {
    const Component = r.component;
    const Guarded = () => {
      const me = useMe();
      const ok = !r.permission || me.grants.some((g) => g.permission === r.permission || g.permission === '*');
      return ok ? <Component /> : <NotAvailable />;
    };
    return createRoute({
      getParentRoute: () => parent,
      path: r.path === '/' ? '/' : r.path,
      component: Guarded,
      ...(r.validateSearch ? { validateSearch: r.validateSearch } : {}),
    });
  });
  return parent.addChildren(children);
});

const routeTree = rootRoute.addChildren([
  ...publicRoutes,
  shellRoute.addChildren([dashboardRoute, developerRoute, notAvailableRoute, ...coreRouteObjs, ...moduleTrees]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent', defaultViewTransition: true });
