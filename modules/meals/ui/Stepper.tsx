import { Button } from '@hct/ui';
import { Minus, Plus } from 'lucide-react';

export function Stepper(p: { label: string; hint?: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div>
        <div className="font-medium">{p.label}</div>
        {p.hint ? <div className="text-[13px] text-muted-foreground">{p.hint}</div> : null}
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`Fewer ${p.label}`}
          disabled={p.value <= 0}
          onClick={() => p.onChange(p.value - 1)}
        >
          <Minus className="size-4" />
        </Button>
        <span className="tabular w-6 text-center text-lg">{p.value}</span>
        <Button type="button" variant="outline" size="icon" aria-label={`More ${p.label}`} onClick={() => p.onChange(p.value + 1)}>
          <Plus className="size-4" />
        </Button>
      </div>
    </div>
  );
}

export type CountState = { adults: number; kids3Up: number; kidsUnder3: number; guests: number };

export function CountSteppers({ v, set, noGuests }: { v: CountState; set: (v: CountState) => void; noGuests?: boolean }) {
  return (
    <div className="divide-y">
      <Stepper label="Adults" value={v.adults} onChange={(adults) => set({ ...v, adults })} />
      <Stepper label="Kids 3 and up" value={v.kids3Up} onChange={(kids3Up) => set({ ...v, kids3Up })} />
      <Stepper label="Kids under 3" hint="Not counted for food" value={v.kidsUnder3} onChange={(kidsUnder3) => set({ ...v, kidsUnder3 })} />
      {noGuests ? null : <Stepper label="Guests" value={v.guests} onChange={(guests) => set({ ...v, guests })} />}
    </div>
  );
}
