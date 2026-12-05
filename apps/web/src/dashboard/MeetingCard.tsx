import { type MeetingSummary, pagePath } from '@hct/contracts';
import { useCapability, useMe } from '@hct/kernel-sdk/client';
import { Button, UiLink, cn, toast } from '@hct/ui';
import { Copy, MapPin } from 'lucide-react';

export const fmt = (d: Date, tz: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, ...o }).format(d);

/** Date block (weekday, day, month) in the accent colors; struck through when cancelled. */
export function MeetingDate(props: { meeting: Pick<MeetingSummary, 'startsAt' | 'status'>; tz: string; className?: string }) {
  const { meeting, tz } = props;
  return (
    <div className={cn('text-center leading-tight', meeting.status === 'cancelled' && 'line-through opacity-60', props.className)}>
      <div className="text-[13px] font-semibold uppercase opacity-85">{fmt(meeting.startsAt, tz, { weekday: 'long' })}</div>
      <div className="text-[44px] leading-none font-semibold tracking-tight">{fmt(meeting.startsAt, tz, { day: 'numeric' })}</div>
      <div className="text-[13px] font-semibold uppercase opacity-85">
        {fmt(meeting.startsAt, tz, { month: 'short' })} · {fmt(meeting.startsAt, tz, { hour: 'numeric', minute: '2-digit' })}
      </div>
    </div>
  );
}

/**
 * The next meeting: date block, title, one line per tool (`meeting.fragments`) and the link to the house church page.
 */
export function MeetingCard(props: { meeting: MeetingSummary; tz: string; title: string }) {
  const { meeting, tz } = props;
  const me = useMe();
  const frags = useCapability('meeting.fragments', { meetingIds: [meeting.id] });
  const lines = [...(frags.data ?? [])].sort((a, b) => a.order - b.order);
  return (
    <section
      aria-label="Next meeting"
      className="grid overflow-hidden rounded-lg border bg-card min-[760px]:grid-cols-[150px_minmax(0,1fr)]"
    >
      <div className="flex items-center gap-4 bg-accent px-5 py-4 text-primary min-[760px]:flex-col min-[760px]:justify-center min-[760px]:gap-0.5">
        <MeetingDate meeting={meeting} tz={tz} />
      </div>
      <div className="grid content-start gap-2 px-5 py-4">
        <h2 className="text-[18px]">{props.title}</h2>
        {meeting.location ? (
          <div className="flex items-start gap-2 text-[14px]">
            <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>{meeting.location}</span>
          </div>
        ) : null}
        {lines.map((l) => (
          <div key={`${l.key}-${l.label}`} className="grid grid-cols-[84px_minmax(0,1fr)] gap-2 text-[14px]">
            <span className="text-[13px] text-muted-foreground">{l.label}</span>
            <span>
              {l.href ? (
                <UiLink to={l.href} className="text-primary hover:underline">
                  {l.text}
                </UiLink>
              ) : (
                l.text
              )}
            </span>
          </div>
        ))}
        {meeting.note ? <p className="text-[14px] text-muted-foreground">{meeting.note}</p> : null}
        {me.user.pageSlug ? <PageLinks slug={me.user.pageSlug} /> : null}
      </div>
    </section>
  );
}

/** Where members and guests go: the house church page. */
function PageLinks({ slug }: { slug: string }) {
  const url = `${window.location.origin}${pagePath(slug)}`;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px]">
      <UiLink to={pagePath(slug)} className="text-primary hover:underline">
        Open the house church page
      </UiLink>
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 text-muted-foreground"
        onClick={async () => {
          await navigator.clipboard.writeText(url).catch(() => {});
          toast('Link copied');
        }}
      >
        <Copy /> Copy link
      </Button>
    </div>
  );
}
