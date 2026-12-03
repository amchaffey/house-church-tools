import { Button, Dialog, DialogContent, Popover, PopoverContent, PopoverTrigger, Textarea, toast } from '@hct/ui';
import { useQuery } from '@hct/kernel-sdk/client';
import { Check, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Input } from '@hct/ui';
import { client, orpc, useRefresh } from './api.ts';

type Picked = { id: string; name: string };

export function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const m = window.matchMedia('(max-width: 639px)');
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

/** Search the directory and pick one or more people. Meeting RSVPs ("Here tonight") show first when Meals provides them. */
function PersonPicker(props: { value: Picked[]; onChange: (v: Picked[]) => void }) {
  const [q, setQ] = useState('');
  const here = useQuery(orpc.hereTonight.queryOptions());
  const found = useQuery(orpc.searchPeople.queryOptions({ input: { q } }));
  const has = (id: string) => props.value.some((p) => p.id === id);
  const toggle = (p: Picked) => props.onChange(has(p.id) ? props.value.filter((x) => x.id !== p.id) : [...props.value, p]);
  const tonight = here.data ?? [];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {props.value.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => toggle(p)}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-hue-gold-tint px-3 text-[13px] font-medium text-hue-gold"
          >
            {p.name} <X className="size-3.5" aria-label="Remove" />
          </button>
        ))}
      </div>
      {tonight.length > 0 && q === '' ? (
        <div>
          <div className="mb-1 text-[12px] font-semibold tracking-wider text-muted-foreground uppercase">Here tonight</div>
          <div className="flex flex-wrap gap-1.5">
            {tonight.map((p) => (
              <Button key={p.id} type="button" size="sm" variant={has(p.id) ? 'default' : 'outline'} onClick={() => toggle(p)}>
                {p.name}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" />
      <div className="max-h-44 overflow-y-auto rounded-md border">
        {(found.data ?? []).map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => toggle(p)}
            className="flex min-h-11 w-full items-center justify-between px-3 text-left text-[15px] hover:bg-muted"
          >
            {p.name}
            {has(p.id) ? <Check className="size-4 text-primary" /> : null}
          </button>
        ))}
        {found.data?.length === 0 ? <div className="p-3 text-[13px] text-muted-foreground">Nobody found.</div> : null}
      </div>
    </div>
  );
}

/** One field, Enter saves (Shift+Enter adds a line). Several people = one copy each. */
export function CaptureForm(props: {
  /** Person already chosen (person page, Ministry Map). Omit to show the picker. */
  fixedPersonId?: string;
  source?: { type: string; id: string };
  onSaved: () => void;
}) {
  const refresh = useRefresh();
  const [text, setText] = useState('');
  const [people, setPeople] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const ids = props.fixedPersonId ? [props.fixedPersonId] : people.map((p) => p.id);
  const ready = text.trim().length > 0 && ids.length > 0;

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const { ids: created } = await client.createRequests({
        personIds: ids,
        body: text.trim(),
        ...(props.source ? { source: props.source } : {}),
      });
      toast('Prayer request saved', {
        action: {
          label: 'Undo',
          onClick: async () => {
            await Promise.all(created.map((id) => client.deleteRequest({ id })));
            refresh();
          },
        },
      });
      setText('');
      setPeople([]);
      refresh();
      props.onSaved();
    } catch {
      toast('Could not save the request. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {props.fixedPersonId ? null : <PersonPicker value={people} onChange={setPeople} />}
      <Textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save();
          }
        }}
        placeholder="What should we pray for?"
        aria-label="Prayer request"
        maxLength={2000}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] text-muted-foreground">
          {ids.length > 1 ? `Saves one request for each of ${ids.length} people. ` : ''}Enter saves.
        </span>
        <Button type="submit" disabled={!ready || busy}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** Popover on larger screens, bottom sheet on phones. */
export function CaptureHost(props: {
  label: string;
  title?: string;
  variant?: 'default' | 'outline';
  size?: 'default' | 'sm';
  fixedPersonId?: string;
  source?: { type: string; id: string };
}) {
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const form = <CaptureForm fixedPersonId={props.fixedPersonId} source={props.source} onSaved={() => setOpen(false)} />;
  const button = (
    <Button size={props.size} variant={props.variant} onClick={phone ? () => setOpen(true) : undefined}>
      <Plus /> {props.label}
    </Button>
  );
  if (phone)
    return (
      <>
        {button}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            title={props.title ?? 'New prayer request'}
            className="top-auto bottom-0 left-0 max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-b-none"
          >
            {form}
          </DialogContent>
        </Dialog>
      </>
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent className="w-80" align="end">
        <div className="mb-3 text-[15px] font-semibold">{props.title ?? 'New prayer request'}</div>
        {form}
      </PopoverContent>
    </Popover>
  );
}

/** Contribution to the `person.actions` slot (People profile, Ministry Map). */
export function PrayerRequestAction(props: { person: { type: string; id: string }; source?: { type: string; id: string } }) {
  return (
    <CaptureHost
      fixedPersonId={props.person.id}
      source={props.source}
      title="Prayer request"
      label="Prayer request"
      size="sm"
      variant="outline"
    />
  );
}
