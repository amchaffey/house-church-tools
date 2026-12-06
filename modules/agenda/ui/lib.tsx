import { useQueryClient } from '@hct/kernel-sdk/client';
import { Badge, Button, Input, useFuzzySearch } from '@hct/ui';
import { X } from 'lucide-react';
import { useRef, useState } from 'react';
import { client } from './api.ts';

export const fmtDate = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d);
export const fmtTime = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d);
export const fmtDay = (day: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(
    new Date(`${day}T12:00:00Z`),
  );
export const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const toDayInput = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);

/** Build a Date from a local date + time typed in the house church time zone. */
export function zonedDate(day: string, time: string, tz: string): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(guess);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'));
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}

export const PHASE_LABEL: Record<string, string> = {
  inbox: 'Inbox open',
  picking: 'Picking top three',
  finalizing: 'Shepherds finalizing',
  published: 'Agenda published',
  in_progress: 'In progress',
  closed: 'Closed',
  cancelled: 'Canceled',
};
export const PhaseBadge = ({ phase }: { phase: string }) => (
  <Badge hue={phase === 'cancelled' ? undefined : 'pine'}>{PHASE_LABEL[phase] ?? phase}</Badge>
);

export function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

export interface Picked {
  kind: 'person' | 'group';
  id: string;
  name: string;
}

/** Search-and-add picker for people (and optionally groups). */
export function Picker(props: {
  value: Picked[];
  onChange: (v: Picked[]) => void;
  groups?: { id: string; name: string }[];
  label: string;
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Picked[]>([]);
  const searchGroups = useFuzzySearch(props.groups, { fields: { name: (g) => g.name } });
  const latest = useRef('');
  const search = async (text: string) => {
    setQ(text);
    latest.current = text;
    const people = text.trim() ? await client.meeting.people({ q: text }) : [];
    if (latest.current !== text) return; // a newer keystroke already started its own search
    const gs = text.trim() ? searchGroups(text) : [];
    setFound([
      ...gs.map((g) => ({ kind: 'group' as const, id: g.id, name: g.name })),
      ...people.map((p) => ({ kind: 'person' as const, id: p.id, name: p.name })),
    ]);
  };
  const has = (x: Picked) => props.value.some((v) => v.kind === x.kind && v.id === x.id);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {props.value.map((p) => (
          <Badge key={p.kind + p.id} variant="accent" className="gap-1">
            {p.name}
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => props.onChange(props.value.filter((v) => v !== p))}>
              <X className="size-3" />
            </button>
          </Badge>
        ))}
      </div>
      <Input aria-label={props.label} placeholder={props.label} value={q} onChange={(e) => search(e.target.value)} />
      {found.filter((f) => !has(f)).length ? (
        <div className="flex flex-wrap gap-1.5">
          {found
            .filter((f) => !has(f))
            .map((f) => (
              <Button
                key={f.kind + f.id}
                size="sm"
                variant="outline"
                type="button"
                onClick={() => {
                  props.onChange([...props.value, f]);
                  setQ('');
                  setFound([]);
                }}
              >
                + {f.name}
                {f.kind === 'group' ? ' (group)' : ''}
              </Button>
            ))}
        </div>
      ) : null}
    </div>
  );
}
