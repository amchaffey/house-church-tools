import { type PageItem, type PageViewer, bubblePath, pagePath } from '@hct/contracts';
import { Button, ThemeToggle, ToolIcon, cn } from '@hct/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { BookOpen, ChevronRight, ExternalLink, House, Link2, Lock, MapPin, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { GlassBackdrop } from '../dashboard/GlassBackdrop.tsx';
import { HALO } from '../dashboard/halo.ts';
import { fmt } from '../dashboard/MeetingCard.tsx';
import { authClient, kernel } from '../lib.ts';
import { moduleUis } from '../modules.ts';
import { mapsSearchUrl } from './util.ts';
import { usePageHead } from './usePageHead.ts';

type PageData = Awaited<ReturnType<typeof kernel.page.get>>;
type Item = PageData['items'][number];
type MeetingData = Exclude<PageData['meeting'], null | { locked: true }>;

const card = 'rounded-lg border bg-card';

export const usePageData = (slug: string) => useQuery({ queryKey: ['page', slug], queryFn: () => kernel.page.get({ slug }), retry: false });

/** Shown for an address that is not a house church page (and for a slug the app itself uses). */
export function NoPage() {
  return (
    <Frame>
      <div className={cn(card, 'mt-24 grid gap-3 p-5 text-center')}>
        <h1 className="text-[20px]">No house church page at this address</h1>
        <p className="text-muted-foreground">Check the address, or ask the person who shared it with you.</p>
        <Link to="/" className="text-primary hover:underline">
          Go to the app
        </Link>
      </div>
    </Frame>
  );
}

/** `/<slug>`: the house church page. Public: works signed out (a visitor sees what the admin switched to Anyone). */
export function HouseChurchPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const q = usePageData(slug);
  usePageHead(slug, q.data?.community.name ?? 'House church');
  if (q.isPending)
    return (
      <Frame>
        <div className="mt-24 h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      </Frame>
    );
  if (q.isError || !q.data) return <NoPage />;
  const { community, viewer, meeting, items } = q.data;
  const week = items.filter((i) => i.section === 'week');
  const always = items.filter((i) => i.section === 'always');
  const pageViewer: PageViewer = { personId: viewer.personId, via: viewer.member ? 'session' : 'anon', member: viewer.member };
  return (
    <>
      <GlassBackdrop seed={community.glassSeed} enabled={community.glassEnabled} />
      <Frame>
        <header className="mb-[22px] text-center">
          <div className="mx-auto mb-3.5 grid size-11 place-items-center rounded-xl bg-primary text-primary-foreground">
            <House className="size-5" strokeWidth={1.75} />
          </div>
          <h1 className="text-[32px] leading-[1.15] font-semibold tracking-[-0.02em]" style={HALO}>
            {community.name}
          </h1>
          {community.verse ? (
            <p className="mx-auto mt-2.5 max-w-[380px] text-muted-foreground dark:text-foreground/80" style={HALO}>
              {community.verse}
            </p>
          ) : null}
        </header>

        {meeting ? <NextMeeting meeting={meeting} slug={slug} tz={community.timezone} /> : null}
        {!meeting && items.length === 0 ? <div className={cn(card, 'p-5 text-center text-muted-foreground')}>Nothing here yet.</div> : null}
        <Section title="This week" items={week} slug={slug} viewer={pageViewer} />
        <Section title="Always" items={always} slug={slug} viewer={pageViewer} />

        <footer
          className="flex flex-col items-center gap-2 text-center text-[13.5px] text-muted-foreground dark:text-foreground/80"
          style={HALO}
        >
          {viewer.signedIn ? (
            <>
              <span style={HALO}>
                Signed in as {viewer.firstName ?? 'you'} ·{' '}
                <button
                  type="button"
                  className="font-medium text-primary"
                  onClick={async () => {
                    await authClient.signOut();
                    window.location.assign(pagePath(slug));
                  }}
                >
                  Sign out
                </button>
              </span>
              {viewer.canEditPage || viewer.hasTools ? (
                <span className="flex gap-4" style={HALO}>
                  {viewer.canEditPage ? (
                    <Link to="/admin/page" className="font-medium text-primary">
                      Edit this page
                    </Link>
                  ) : null}
                  {viewer.hasTools ? (
                    <Link to="/" className="font-medium text-primary">
                      Open tools
                    </Link>
                  ) : null}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <Button asChild>
                <Link to="/sign-in" search={{ next: pagePath(slug) }}>
                  Sign in
                </Link>
              </Button>
              <span style={HALO}>New here? Ask the person who invited you for an account.</span>
            </>
          )}
        </footer>
      </Frame>
    </>
  );
}

function Frame(props: { children: ReactNode }) {
  return (
    <>
      <ThemeToggle fixed />
      <main className="mx-auto w-full max-w-[480px] px-4 pt-11 pb-10">{props.children}</main>
    </>
  );
}

function Section(props: { title: string; items: Item[]; slug: string; viewer: PageViewer }) {
  if (props.items.length === 0) return null;
  return (
    <section className="mb-6">
      <h2
        className="mx-1 mb-2 text-[12px] font-semibold tracking-[0.05em] text-muted-foreground uppercase dark:text-foreground/80"
        style={HALO}
      >
        {props.title}
      </h2>
      <div className="flex flex-col gap-2.5">
        {props.items.map((item) => (
          <Row key={item.id} item={item} slug={props.slug} viewer={props.viewer} />
        ))}
      </div>
    </section>
  );
}

const rowClass = cn(card, 'flex items-center gap-3.5 px-3.5 py-3 transition duration-150 hover:-translate-y-px hover:shadow-hover');

/** One full-width white card: tool icon, title, status line, chevron (or lock / external-link). */
function Row(props: { item: Item; slug: string; viewer: PageViewer }) {
  const { item, slug, viewer } = props;
  const isLink = item.module === 'core' && item.kind === 'link';
  const ui = moduleUis.find((m) => m.id === item.module)?.ui;
  const icon = isLink ? (
    <ToolIcon hue="primary" icon={Link2} />
  ) : ui ? (
    <ToolIcon hue={ui.tile.hue} icon={ui.tile.icon} />
  ) : (
    <ToolIcon hue="slate" icon={Link2} />
  );
  const Status = ui?.pageItems?.[item.kind]?.Status;
  const text = item.locked ? (
    'Members only'
  ) : Status ? (
    <Status item={item as PageItem} slug={slug} viewer={viewer} />
  ) : (
    (item as { subtitle?: string | null }).subtitle
  );
  const body = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <b className="block text-[16px] font-semibold">{item.title}</b>
        {text ? <span className="block text-[13.5px] text-muted-foreground">{text}</span> : null}
      </span>
      {item.locked ? (
        <Lock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      ) : isLink ? (
        <ExternalLink className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      ) : (
        <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      )}
    </>
  );
  if (item.locked)
    return (
      <Link to="/sign-in" search={{ next: isLink ? pagePath(slug) : bubblePath(slug, item.id) }} className={rowClass}>
        {body}
      </Link>
    );
  if (isLink)
    return (
      <a href={(item as { url?: string | null }).url ?? '#'} target="_blank" rel="noopener noreferrer" className={rowClass}>
        {body}
      </a>
    );
  return (
    <Link to="/$slug/$itemId" params={{ slug, itemId: item.id }} className={rowClass}>
      {body}
    </Link>
  );
}

/** The kernel-owned next meeting card (`core.meeting`). */
function NextMeeting(props: { meeting: NonNullable<PageData['meeting']>; slug: string; tz: string }) {
  const { meeting, slug, tz } = props;
  if ('locked' in meeting)
    return (
      <Link to="/sign-in" search={{ next: pagePath(slug) }} className={cn(card, 'mb-[22px] flex items-start gap-3.5 px-4 py-3.5')}>
        <DateBlock />
        <span className="min-w-0 flex-1">
          <h2 className="text-[16px] font-semibold">Next meeting</h2>
          <span className="mt-0.5 flex items-start gap-1.5 text-[14px] text-muted-foreground">
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
            Sign in to see where we meet
          </span>
        </span>
      </Link>
    );
  const m: MeetingData = meeting;
  return (
    <section aria-label="Next meeting" className={cn(card, 'mb-[22px] flex items-start gap-3.5 px-4 py-3.5')}>
      <DateBlock startsAt={m.startsAt} tz={tz} cancelled={m.cancelled} />
      <div className="min-w-0 flex-1">
        <h2 className={cn('text-[16px] font-semibold', m.cancelled && 'line-through opacity-60')}>
          {fmt(m.startsAt, tz, { weekday: 'long', month: 'short', day: 'numeric' })} ·{' '}
          {fmt(m.startsAt, tz, { hour: 'numeric', minute: '2-digit' })}
        </h2>
        {m.cancelled ? (
          <p className="mt-1 text-[14px] font-medium text-warning">Canceled{m.note ? `: ${m.note}` : '.'}</p>
        ) : (
          <>
            {m.title ? <p className="mt-0.5 text-[14px] text-muted-foreground">{m.title}</p> : null}
            {m.location ? (
              <div className="mt-1 flex items-start gap-1.5 text-[14px] text-muted-foreground">
                <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                <a href={mapsSearchUrl(m.location)} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                  {m.location}
                </a>
              </div>
            ) : null}
            {m.fragments.map((f) => (
              <div key={`${f.key}-${f.label}`} className="mt-1 flex items-start gap-1.5 text-[14px] text-muted-foreground">
                {f.label.toLowerCase().includes('teach') ? (
                  <BookOpen className="mt-0.5 size-4 shrink-0" aria-hidden />
                ) : (
                  <Users className="mt-0.5 size-4 shrink-0" aria-hidden />
                )}
                <span>
                  {f.label}: {f.text}
                </span>
              </div>
            ))}
            {m.note ? <p className="mt-1 text-[14px] text-muted-foreground">{m.note}</p> : null}
          </>
        )}
      </div>
    </section>
  );
}

function DateBlock(props: { startsAt?: Date; tz?: string; cancelled?: boolean }) {
  const { startsAt, tz = 'America/Chicago' } = props;
  return (
    <div
      className={cn('w-[52px] shrink-0 rounded-[10px] bg-accent py-1.5 pb-[7px] text-center text-primary', props.cancelled && 'opacity-60')}
    >
      <small className="block text-[11px] font-semibold tracking-[0.04em] uppercase">
        {startsAt ? fmt(startsAt, tz, { weekday: 'short' }) : 'Next'}
      </small>
      <b className="block text-[22px] leading-[1.1] font-semibold text-foreground">
        {startsAt ? fmt(startsAt, tz, { day: 'numeric' }) : <Lock className="mx-auto mt-0.5 size-[18px]" aria-hidden />}
      </b>
    </div>
  );
}
