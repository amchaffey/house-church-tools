import { Link, useQuery, useMutation, useQueryClient } from '@hct/kernel-sdk/client';
import { Badge, Button, Checkbox, EmptyState, Input, Label, PageHeader, Select, Sheet, SheetContent, Textarea, toast } from '@hct/ui';
import { CalendarDays, Pencil } from 'lucide-react';
import { useState } from 'react';
import { client, errMsg, fmtDay, fmtTime, orpc } from '../api.ts';

const toLocalInput = (d: Date) => {
  const x = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return x.toISOString().slice(0, 16);
};

export function MeetingsPage() {
  const q = useQuery(orpc.meetings.list.queryOptions({ input: {} }));
  const [editing, setEditing] = useState<string | null>(null);
  const data = q.data;
  return (
    <>
      <PageHeader title="Meetings" description="Who is doing what, night by night." />
      {q.isPending ? <div className="h-40 animate-pulse rounded-lg bg-muted" /> : null}
      {q.isError ? <p className="text-destructive">{errMsg(q.error)}</p> : null}
      {data && data.rows.length === 0 ? <EmptyState icon={CalendarDays} text="No meetings yet." /> : null}
      {data && data.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[720px] text-left text-[15px]">
            <thead className="bg-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Date</th>
                {data.columns.map((c) => (
                  <th key={c.key} className="px-3 py-2 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {c.label}
                    {data.editable.includes(c.key) && data.scheduleKeys[c.key] ? (
                      <Link to={`/scheduling/board/${data.scheduleKeys[c.key]}`} className="ml-2 text-primary normal-case">
                        edit
                      </Link>
                    ) : null}
                  </th>
                ))}
                {data.canEdit ? <th className="w-10" /> : null}
              </tr>
            </thead>
            <tbody>
              {data.rows.map(({ meeting: m, fragments, mine }) => {
                const cancelled = m.status === 'cancelled';
                return (
                  <tr key={m.id} className={`border-t align-top ${cancelled ? 'bg-muted/50 text-muted-foreground' : ''}`}>
                    <td className="whitespace-nowrap px-3 py-2 font-medium">
                      {fmtDay(m.startsAt)}
                      <div className="text-[13px] font-normal text-muted-foreground">{fmtTime(m.startsAt)}</div>
                    </td>
                    {cancelled ? (
                      <td colSpan={data.columns.length} className="px-3 py-2">
                        No House Church{m.note ? `: ${m.note}` : ''}
                      </td>
                    ) : (
                      data.columns.map((c) => {
                        const f = fragments.find((x) => x.key === c.key);
                        const isMine = mine.includes(c.key);
                        return (
                          <td key={c.key} className="px-3 py-2">
                            {f ? (
                              <span className={isMine ? 'rounded bg-accent px-1.5 py-0.5 font-medium text-primary' : ''}>
                                {f.href ? (
                                  <Link to={f.href} className="text-primary">
                                    {f.text}
                                  </Link>
                                ) : (
                                  f.text
                                )}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </td>
                        );
                      })
                    )}
                    {data.canEdit ? (
                      <td className="px-1">
                        <Button variant="ghost" size="icon" aria-label="Edit meeting" onClick={() => setEditing(m.id)}>
                          <Pencil className="size-4" />
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {editing ? <MeetingEditor meetingId={editing} onClose={() => setEditing(null)} /> : null}
      <p className="mt-3 text-[13px] text-muted-foreground">
        Your own assignments are highlighted. <Badge variant="outline">Cancelled</Badge> nights stay in the list.
      </p>
    </>
  );
}

function MeetingEditor({ meetingId, onClose }: { meetingId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery(orpc.meeting.get.queryOptions({ input: { meetingId } }));
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Edit meeting" description="Changes reach the calendar and every schedule.">
        {q.data ? (
          <EditorForm
            data={q.data}
            onSaved={() => {
              qc.invalidateQueries({ queryKey: orpc.meetings.list.key() });
              onClose();
            }}
          />
        ) : (
          <div className="h-32 animate-pulse rounded-lg bg-muted" />
        )}
      </SheetContent>
    </Sheet>
  );
}

function EditorForm({
  data,
  onSaved,
}: {
  data: NonNullable<ReturnType<typeof useQuery<Awaited<ReturnType<typeof client.meeting.get>>>>['data']>;
  onSaved: () => void;
}) {
  const m = data.meeting;
  const [f, setF] = useState({
    title: m.title ?? '',
    location: m.location ?? '',
    note: m.note ?? '',
    kind: m.kind,
    startsAt: toLocalInput(m.startsAt),
    endsAt: toLocalInput(m.endsAt),
    cancelled: m.status === 'cancelled',
    emailEveryone: false,
  });
  // only the boxes the user changed are sent; the others follow the meeting kind (or their saved override)
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const shown = (n: (typeof data.needs)[number]) => touched[n.scheduleKey] ?? (n.overridden ? n.needed : !n.skipKinds.includes(f.kind));
  const save = useMutation({
    mutationFn: () =>
      client.meeting.save({
        meetingId: m.id,
        title: f.title || null,
        location: f.location || null,
        note: f.note || null,
        kind: f.kind,
        startsAt: new Date(f.startsAt),
        endsAt: new Date(f.endsAt),
        cancelled: f.cancelled,
        emailEveryone: f.emailEveryone,
        needs: Object.entries(touched).map(([scheduleKey, needed]) => ({ scheduleKey, needed })),
      }),
    onSuccess: () => {
      toast('Meeting saved');
      onSaved();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label>Starts</Label>
          <Input disabled={!data.admin} type="datetime-local" value={f.startsAt} onChange={(e) => set('startsAt', e.target.value)} />
        </div>
        <div>
          <Label>Ends</Label>
          <Input disabled={!data.admin} type="datetime-local" value={f.endsAt} onChange={(e) => set('endsAt', e.target.value)} />
        </div>
      </div>
      <div>
        <Label>Kind</Label>
        <Select
          disabled={!data.admin}
          value={f.kind}
          onValueChange={(v) => set('kind', v)}
          options={data.kinds.map((k) => ({ value: k.key, label: k.label }))}
        />
      </div>
      <div>
        <Label>Title (the topic)</Label>
        <Input disabled={!data.admin} value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Romans 8:1-17" />
      </div>
      <div>
        <Label>Location override</Label>
        <Input disabled={!data.admin} value={f.location} onChange={(e) => set('location', e.target.value)} />
      </div>
      <div className="flex items-center gap-2">
        <Checkbox disabled={!data.admin} checked={f.cancelled} onCheckedChange={(v) => set('cancelled', v === true)} id="cancelled" />
        <Label htmlFor="cancelled">Cancelled</Label>
      </div>
      <div>
        <Label>{f.cancelled ? 'Reason (shown on the calendar)' : 'Note'}</Label>
        <Textarea disabled={!data.admin} value={f.note} onChange={(e) => set('note', e.target.value)} />
      </div>
      {f.cancelled && m.status !== 'cancelled' ? (
        <div className="flex items-center gap-2">
          <Checkbox checked={f.emailEveryone} onCheckedChange={(v) => set('emailEveryone', v === true)} id="email" />
          <Label htmlFor="email">Email everyone</Label>
        </div>
      ) : null}
      <fieldset>
        <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Needs</legend>
        <div className="flex flex-wrap gap-4">
          {data.needs.map((n) => (
            <div key={n.scheduleKey} className="flex items-center gap-2">
              <Checkbox
                checked={shown(n)}
                disabled={!n.canEdit}
                onCheckedChange={(v) => setTouched((x) => ({ ...x, [n.scheduleKey]: v === true }))}
                id={`need-${n.scheduleKey}`}
              />
              <Label htmlFor={`need-${n.scheduleKey}`}>{n.name}</Label>
            </div>
          ))}
        </div>
        <p className="mt-1 text-[13px] text-muted-foreground">Defaults come from the meeting kind. Untick Childcare for a game night.</p>
      </fieldset>
      <Button type="submit" disabled={save.isPending}>
        Save
      </Button>
    </form>
  );
}
