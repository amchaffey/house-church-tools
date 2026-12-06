import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

/** Right-hand sheet for add/edit forms. Full screen on phones. */
export const Sheet = D.Root;
export const SheetTrigger = D.Trigger;
export const SheetClose = D.Close;

export function SheetContent(props: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Under 700px wide, slide up from the bottom (85% tall, rounded top) instead of filling the screen. */
  bottomOnPhone?: boolean;
}) {
  return (
    <D.Portal>
      <D.Overlay data-hct-overlay className="fixed inset-0 z-50 bg-black/40 [animation:hct-fade-in_180ms_var(--ease)]" />
      <D.Content
        data-hct-overlay
        className={cn(
          'fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l bg-card shadow-overlay sm:max-w-[480px] [animation:hct-sheet-in_260ms_var(--ease)]',
          props.bottomOnPhone &&
            'max-[699px]:inset-x-0 max-[699px]:top-auto max-[699px]:bottom-0 max-[699px]:h-[85dvh] max-[699px]:rounded-t-xl max-[699px]:border-t max-[699px]:border-l-0 max-[699px]:[animation:hct-rise-in_220ms_var(--ease)]',
          props.className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b p-4 sm:p-5">
          <div>
            <D.Title className="text-lg font-semibold">{props.title}</D.Title>
            {props.description ? (
              <D.Description className="text-[13px] text-muted-foreground">{props.description}</D.Description>
            ) : (
              <D.Description className="sr-only">{props.title}</D.Description>
            )}
          </div>
          <D.Close aria-label="Close" className="rounded-md p-2 hover:bg-muted">
            <X className="size-5" />
          </D.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">{props.children}</div>
        {props.footer ? <div className="flex justify-end gap-2 border-t p-4">{props.footer}</div> : null}
      </D.Content>
    </D.Portal>
  );
}
