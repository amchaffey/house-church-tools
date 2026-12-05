import { useMe } from '@hct/kernel-sdk/client';
import { Badge, EmptyState, ToolIcon } from '@hct/ui';
import { Link, Navigate } from '@tanstack/react-router';
import { Church } from 'lucide-react';
import { dashboardOverride } from '../core-routes.tsx';
import { moduleUis } from '../modules.ts';

/**
 * PLACEHOLDER dashboard: lists tiles only. The real one (greeting, next-meeting card, RSVP slot,
 * GlassBackdrop, upcoming meetings) replaces it via `dashboardOverride` in core-routes.tsx.
 */
export function Dashboard() {
  const Override = dashboardOverride.Component;
  const me = useMe();
  // People with no tool permission beyond what everyone gets open on their house church page, not an empty dashboard.
  if (me.user.communityId && me.user.pageSlug && !me.user.hasTools)
    return <Navigate to="/h/$slug" params={{ slug: me.user.pageSlug }} replace />;
  if (Override) return <Override />;
  const tiles = me.modules.flatMap((m) => {
    const reg = moduleUis.find((x) => x.id === m.id);
    return reg ? [{ ...m, ui: reg.ui }] : [];
  });
  return (
    <main className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8">
      <h1 className="mb-6 text-[24px]">Hello, {me.user.name.split(' ')[0]}</h1>
      {!me.user.communityId ? (
        <EmptyState icon={Church} text="You are not in a house church yet. A church admin can create one." />
      ) : tiles.length === 0 ? (
        <EmptyState text="No tools are available to you yet." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tiles.map(({ id, mode, ui }) => (
            <Link
              key={id}
              to={`/${id}`}
              className="flex items-start gap-3 rounded-lg border bg-card p-4 transition hover:-translate-y-0.5 hover:shadow-hover"
            >
              <ToolIcon hue={ui.tile.hue} icon={ui.tile.icon} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-semibold">
                  {ui.tile.label}
                  {mode === 'develop' ? <Badge>Develop</Badge> : mode === 'test' ? <Badge variant="warning">Test</Badge> : null}
                </div>
                <div className="text-[13px] text-muted-foreground">{ui.tile.Status ? <ui.tile.Status /> : null}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
