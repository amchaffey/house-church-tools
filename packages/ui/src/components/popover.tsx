import { Popover as P } from 'radix-ui';
import { cn } from '../lib/cn.ts';

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverClose = P.Close;

export function PopoverContent({ className, ...props }: React.ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        sideOffset={6}
        className={cn('z-50 w-72 rounded-lg border bg-card p-4 shadow-overlay [animation:hct-pop-in_180ms_var(--ease)]', className)}
        {...props}
      />
    </P.Portal>
  );
}
