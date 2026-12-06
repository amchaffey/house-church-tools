import type { MeetingSummary } from '@hct/contracts';
import { useCan, useCapability, useMe } from '@hct/kernel-sdk/client';
import { Badge, EmptyState, ToolIcon, UiLink, cn } from '@hct/ui';
import { useQuery } from '@tanstack/react-query';
import { Church, Shield } from 'lucide-react';
import { useMemo } from 'react';
import { kernel } from '../lib.ts';
import { moduleUis } from '../modules.ts';
import { PAGE_TOOL, useCanEditPage } from '../page/PageTool.tsx';
import { GlassBackdrop } from './GlassBackdrop.tsx';
import { HALO } from './halo.ts';
import { MeetingCard, fmt } from './MeetingCard.tsx';

// Muted text on the glass uses foreground/80 in dark mode: the brighter backdrop drops text-muted-foreground below 4.5:1 over the palest panes.
let tilesAnimated = false; // tiles fade up with a stagger on the first load only

function useCommunity() {
  return useQuery({ queryKey: ['community'], queryFn: () => kernel.community.get() });
}

export function DashboardPage() {
  const me = useMe();
  const { can } = useCan();
  const community = useCommunity();
  const meetings = useQuery({
    queryKey: ['meetings', 'upcoming'],
    queryFn: () => kernel.meetings.upcoming({ limit: 8 }),
    enabled: !!me.user.communityId,
  });
  const tz = community.data?.timezone ?? 'America/Chicago';
  const now = new Date();
  const hour = Number(fmt(now, tz, { hour: 'numeric', hour12: false })) % 24;
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = me.user.name.split(' ')[0];

  const list = meetings.data ?? [];
  const next = list.find((m) => m.status !== 'cancelled');
  const cancelled = list.filter((m) => m.status === 'cancelled' && (!next || m.startsAt < next.startsAt)).slice(0, 2);
  const later = list.filter((m) => m !== next && m.startsAt > (next?.startsAt ?? new Date(0))).slice(0, 5);

  const tiles = useMemo(() => {
    const t = me.modules.flatMap((m) => {
      const reg = moduleUis.find((x) => x.id === m.id);
      return reg ? [{ key: m.id, to: `/${m.id}`, mode: m.mode, ui: reg.ui }] : [];
    });
    return t;
  }, [me.modules]);
  const showAdmin = can('admin.manage') || me.user.isChurchAdmin;
  const showPage = useCanEditPage();
  const builtIn = (showPage ? 1 : 0) + (showAdmin ? 1 : 0);

  const animate = !tilesAnimated;
  tilesAnimated = true;

  return (
    <>
      {community.data ? (
        <GlassBackdrop seed={community.data.glassSeed ?? 1} enabled={community.data.glassEnabled ?? !!me.user.communityId} />
      ) : null}
      <main className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 md:py-8 lg:px-8">
        <h1 className="text-[28px] leading-[34px] md:text-[32px] md:leading-[38px]" style={HALO}>
          {greeting}, {first}.
        </h1>
        <p className="text-muted-foreground dark:text-foreground/80" style={HALO}>
          {fmt(now, tz, { weekday: 'long', month: 'long', day: 'numeric' })}
        </p>

        {!me.user.communityId ? (
          <div className="mt-6">
            <EmptyState icon={Church} text="You are not in a house church yet. A church admin can create one." />
            {showAdmin ? (
              <p className="mt-4 text-center">
                <UiLink to="/admin/church/house-churches" className="text-primary hover:underline">
                  Open Admin
                </UiLink>
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <div className="mt-5 mb-7">
              {cancelled.map((m) => (
                <p
                  key={m.id}
                  role="status"
                  className="mb-3 rounded-md border border-warning/40 bg-warning-bg text-warning px-4 py-2.5 text-[15px]"
                >
                  <b>{fmt(m.startsAt, tz, { weekday: 'long' })} is canceled</b>
                  {m.note ? `: ${m.note}` : '.'}
                </p>
              ))}
              {meetings.isPending ? (
                <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
              ) : next ? (
                <MeetingCard meeting={next} tz={tz} title={next.title ?? 'House church'} />
              ) : (
                <div className="rounded-lg border bg-card px-5 py-6 text-muted-foreground">No meetings are scheduled yet.</div>
              )}
            </div>

            <div className="mb-7 grid gap-6 min-[900px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
              <section aria-label="Your tools">
                <div className="mb-3 flex items-baseline justify-between">
                  <h2 className="text-[17px]" style={HALO}>
                    Your tools
                  </h2>
                  <span className="text-[13px] text-muted-foreground dark:text-foreground/80" style={HALO}>
                    {tiles.length + builtIn} available
                  </span>
                </div>
                {tiles.length + builtIn === 0 ? (
                  <EmptyState text="No tools are available to you yet." />
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 min-[1100px]:grid-cols-4">
                    {tiles.map((t, n) => (
                      <Tile
                        key={t.key}
                        n={n}
                        animate={animate}
                        to={t.to}
                        hue={t.ui.tile.hue}
                        icon={t.ui.tile.icon}
                        label={t.ui.tile.label}
                        mode={t.mode}
                        Status={t.ui.tile.Status}
                      />
                    ))}
                    {showPage ? (
                      <Tile
                        n={tiles.length}
                        animate={animate}
                        to="/page"
                        hue={PAGE_TOOL.hue}
                        icon={PAGE_TOOL.icon}
                        label={PAGE_TOOL.label}
                        mode="live"
                        status="Your house church's link page"
                      />
                    ) : null}
                    {showAdmin ? (
                      <Tile
                        n={tiles.length + (showPage ? 1 : 0)}
                        animate={animate}
                        to="/admin"
                        hue="stone"
                        icon={Shield}
                        label="Admin"
                        mode="live"
                        status="Accounts, groups, emails"
                      />
                    ) : null}
                  </div>
                )}
              </section>

              <aside aria-label="Upcoming house church meetings">
                <h2 className="mb-3 text-[17px]" style={HALO}>
                  Upcoming house church meetings
                </h2>
                <div className="rounded-lg border bg-card">
                  {later.length === 0 ? (
                    <p className="px-4 py-4 text-[14px] text-muted-foreground">Nothing else is scheduled yet.</p>
                  ) : null}
                  {later.map((m, i) => (
                    <UpcomingRow key={m.id} meeting={m} tz={tz} first={i === 0} />
                  ))}
                </div>
              </aside>
            </div>
          </>
        )}
      </main>
    </>
  );
}

function Tile(props: {
  to: string;
  hue: string;
  icon: React.ComponentProps<typeof ToolIcon>['icon'];
  label: string;
  mode: 'develop' | 'test' | 'live';
  n: number;
  animate: boolean;
  status?: string;
  Status?: React.ComponentType;
}) {
  return (
    <UiLink
      to={props.to}
      className={cn(
        'relative grid min-h-[136px] content-start gap-3 rounded-lg border bg-card p-4 transition duration-[250ms] hover:-translate-y-0.5 hover:shadow-hover',
        props.animate && '[animation:hct-rise-in_400ms_var(--ease)_both]',
      )}
      style={{ animationDelay: props.animate ? `${props.n * 30}ms` : undefined, ['--h' as string]: `var(--hue-${props.hue})` }}
    >
      {props.mode !== 'live' ? (
        <Badge className="absolute top-3.5 right-3.5" variant={props.mode === 'test' ? 'warning' : 'default'}>
          {props.mode === 'test' ? 'Test' : 'Develop'}
        </Badge>
      ) : null}
      <ToolIcon hue={props.hue} icon={props.icon} />
      <span className="grid gap-0.5">
        <span className="text-[16px] font-semibold">{props.label}</span>
        <span className="text-[13px] text-muted-foreground">{props.Status ? <props.Status /> : props.status}</span>
      </span>
    </UiLink>
  );
}

function UpcomingRow({ meeting, tz, first }: { meeting: MeetingSummary; tz: string; first: boolean }) {
  const me = useMe();
  const cancelled = meeting.status === 'cancelled';
  const assignments = useCapability('meeting.assignments', { meetingId: meeting.id }, { enabled: !cancelled });
  const mine = (assignments.data ?? []).filter((a) => a.assignee.id === me.user.personId);
  return (
    <div className={cn('grid grid-cols-[56px_minmax(0,1fr)] gap-3 px-4 py-3', !first && 'border-t', cancelled && 'opacity-60')}>
      <div className={cn('text-center leading-tight', cancelled && 'line-through')}>
        <div className="text-[13px] text-muted-foreground">{fmt(meeting.startsAt, tz, { weekday: 'short' })}</div>
        <div className="font-semibold whitespace-nowrap">{fmt(meeting.startsAt, tz, { month: 'short', day: 'numeric' })}</div>
      </div>
      <div className="grid gap-0.5">
        {cancelled ? (
          <>
            <div className="line-through">{meeting.title ?? 'House church'}</div>
            <div className="text-[13px] text-muted-foreground">{meeting.note ? `No house church: ${meeting.note}` : 'No house church'}</div>
          </>
        ) : (
          <>
            <div className="font-semibold">{meeting.title ?? 'House church'}</div>
            <div className="text-[13px] text-muted-foreground">
              {fmt(meeting.startsAt, tz, { hour: 'numeric', minute: '2-digit' })}
              {meeting.location ? ` · ${meeting.location}` : ''}
            </div>
            {mine.length ? (
              <div className="mt-0.5 flex flex-wrap gap-1.5">
                {mine.map((a) => (
                  <Badge key={`${a.scheduleKey}-${a.slot}`} variant="accent">
                    You: {a.slot}
                  </Badge>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
