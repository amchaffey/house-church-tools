import { Check, Minus, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';
import { ThemeToggle } from './theme-toggle.tsx';

/**
 * Frame for one-click email landing pages (`/a/<token>`): a centered 440px white card on the plain
 * background with a thin bar naming the house church. Use it in `linkPages` components (RSVP, availability ...).
 * Keep pages short: one answer, saved as people change it, and a link into the app.
 */
export function LandingFrame(props: { communityName?: string | null; children: ReactNode; className?: string }) {
  return (
    <div className="flex min-h-screen items-start justify-center px-4 py-8 sm:items-center">
      <ThemeToggle fixed />
      <div className="w-full max-w-[440px] overflow-hidden rounded-lg border bg-card">
        <div className="border-b px-4 py-3 text-[15px] font-semibold shadow-[inset_0_2px_0_var(--primary)]">
          {props.communityName || 'House Church'}
        </div>
        <div className={cn('grid gap-3.5 p-5', props.className)}>{props.children}</div>
      </div>
    </div>
  );
}

/** Green confirmation line at the top of a landing page ("Your household is coming Friday"). */
export function LandingOk(props: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-2.5 rounded-md bg-success-bg px-3 py-2.5 font-semibold text-success">
      <Check className="size-4 shrink-0" />
      {props.children}
    </div>
  );
}

/** Minus, count, plus (RSVP adults, kids 3 and up, kids under 3, guests). Touch targets are 40px. */
export function Stepper(props: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  const { value, min = 0, max = 99 } = props;
  const btn =
    'grid size-10 place-items-center rounded-md border bg-card hover:bg-muted active:scale-95 disabled:pointer-events-none disabled:opacity-40';
  return (
    <div className="flex items-center justify-between border-t py-2 first:border-t-0">
      <span>{props.label}</span>
      <span className="flex items-center gap-2.5">
        <button
          type="button"
          className={btn}
          aria-label={`Fewer ${props.label.toLowerCase()}`}
          disabled={props.disabled || value <= min}
          onClick={() => props.onChange(Math.max(min, value - 1))}
        >
          <Minus className="size-4" />
        </button>
        <output className="tabular min-w-[22px] text-center font-semibold" aria-live="polite">
          {value}
        </output>
        <button
          type="button"
          className={btn}
          aria-label={`More ${props.label.toLowerCase()}`}
          disabled={props.disabled || value >= max}
          onClick={() => props.onChange(Math.min(max, value + 1))}
        >
          <Plus className="size-4" />
        </button>
      </span>
    </div>
  );
}
