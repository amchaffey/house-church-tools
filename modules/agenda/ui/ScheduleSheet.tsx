import { useQuery } from '@hct/kernel-sdk/client';
import { Button, Input, Label, Sheet, SheetContent, toast } from '@hct/ui';
import { useEffect, useState } from 'react';
import { client, orpc } from './api.ts';
import { Picker, type Picked, addDays, fmtDay, todayIn, useRefresh, zonedDate } from './lib.tsx';

/** Schedule a meeting. `fromMeetingId` copies that meeting's invite list (step 1 of a meeting). */
export function ScheduleSheet(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tz: string;
  fromMeetingId?: string;
  onDone?: (id: string) => void;
}) {
  const settings = useQuery(orpc.meeting.settings.get.queryOptions());
  const groups = useQuery(orpc.meeting.groups.queryOptions());
  const refresh = useRefresh();
  const [title, setTitle] = useState('');
  const [day, setDay] = useState('');
  const [time, setTime] = useState('08:30');
  const [place, setPlace] = useState('');
  const [invitees, setInvitees] = useState<Picked[]>([]);
  const [picksDue, setPicksDue] = useState('');
  const [finDue, setFinDue] = useState('');
  const [busy, setBusy] = useState(false);
  const s = settings.data;

  useEffect(() => {
    if (!s || !props.open) return;
    setTitle((t) => t || s.defaultTitle);
    setPlace((p) => p || s.defaultPlace);
  }, [s, props.open]);
  useEffect(() => {
    if (!groups.data || invitees.length || props.fromMeetingId) return;
    const l = groups.data.find((g) => g.kind === 'leaders');
    if (l) setInvitees([{ kind: 'group', id: l.id, name: l.name }]);
  }, [groups.data, invitees.length, props.fromMeetingId]);
  useEffect(() => {
    if (!day || !s) return;
    setPicksDue(addDays(day, -s.picksOffsetDays));
    setFinDue(addDays(day, -s.finalizeOffsetDays));
  }, [day, s]);

  const save = async () => {
    if (!day || !title || (!invitees.length && !props.fromMeetingId) || !s) return toast('Add a title, a date and at least one invitee');
    setBusy(true);
    try {
      const r = await client.meeting.schedule({
        title,
        startsAt: zonedDate(day, time, props.tz),
        place,
        invitees: invitees.map((i) => ({ kind: i.kind, id: i.id })),
        picksDueOn: picksDue,
        finalizeDueOn: finDue,
        fromMeetingId: props.fromMeetingId ?? null,
      });
      toast('Meeting scheduled. The inbox is open and invitees are emailed.');
      refresh();
      props.onOpenChange(false);
      props.onDone?.(r.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not schedule');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title="Schedule a meeting"
        footer={
          <>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={busy}>
              Schedule and email invitees
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <Label htmlFor="ag-title">Title</Label>
            <Input id="ag-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="ag-day">Date</Label>
              <Input id="ag-day" type="date" min={todayIn(props.tz)} value={day} onChange={(e) => setDay(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="ag-time">Time</Label>
              <Input id="ag-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>
          <div>
            <Label htmlFor="ag-place">Place</Label>
            <Input id="ag-place" value={place} onChange={(e) => setPlace(e.target.value)} />
          </div>
          <div>
            <Label>Invite</Label>
            <Picker label="Add a group or person" value={invitees} onChange={setInvitees} groups={groups.data} />
            <p className="mt-1 text-[13px] text-muted-foreground">Groups update themselves: a new leader is invited automatically.</p>
            {props.fromMeetingId ? (
              <p className="text-[13px] text-muted-foreground">Leave empty to invite the same people as this meeting.</p>
            ) : null}
          </div>
          {day ? (
            <div className="rounded-lg bg-muted p-3 text-[14px]">
              <div>Inbox opens: today</div>
              <div className="mt-2 grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="ag-pd">Top three due</Label>
                  <Input id="ag-pd" type="date" value={picksDue} onChange={(e) => setPicksDue(e.target.value)} />
                  <span className="text-[13px] text-muted-foreground">{picksDue ? fmtDay(picksDue) : ''}</span>
                </div>
                <div>
                  <Label htmlFor="ag-fd">Agenda finalized</Label>
                  <Input id="ag-fd" type="date" value={finDue} onChange={(e) => setFinDue(e.target.value)} />
                  <span className="text-[13px] text-muted-foreground">{finDue ? fmtDay(finDue) : ''}</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
