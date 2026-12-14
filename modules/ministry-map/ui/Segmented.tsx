import { cn } from '@hct/ui';

/** A small row of exclusive choices (radio buttons that look like a toggle). */
export function Segmented<T extends string>(props: {
  value: T;
  onChange: (v: T) => void;
  items: readonly { id: T; label: string; disabled?: boolean }[];
  label: string;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={props.label}
      className={cn('inline-flex max-w-full overflow-x-auto rounded-md border bg-card p-0.5', props.className)}
    >
      {props.items.map((i) => (
        <button
          key={i.id}
          type="button"
          role="radio"
          aria-checked={props.value === i.id}
          disabled={i.disabled}
          onClick={() => props.onChange(i.id)}
          className={cn(
            'h-9 rounded-[6px] px-3 text-[14px] font-medium disabled:opacity-40',
            props.value === i.id ? 'bg-[var(--hue-teal-tint)] text-[var(--hue-teal)]' : 'text-muted-foreground hover:bg-muted',
          )}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}
