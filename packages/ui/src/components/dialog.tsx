import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent(props: { title: string; description?: string; children: ReactNode; className?: string }) {
  return (
    <D.Portal>
      <D.Overlay data-hct-overlay className="fixed inset-0 z-50 bg-black/40 [animation:hct-fade-in_180ms_var(--ease)]" />
      <D.Content
        data-hct-overlay
        className={cn(
          'fixed top-1/2 left-1/2 z-50 w-[calc(100vw-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-card p-5 shadow-overlay [animation:hct-pop-in_200ms_var(--ease)]',
          props.className,
        )}
      >
        <D.Title className="text-base font-semibold">{props.title}</D.Title>
        {props.description ? (
          <D.Description className="mt-1 text-[13px] text-muted-foreground">{props.description}</D.Description>
        ) : (
          <D.Description className="sr-only">{props.title}</D.Description>
        )}
        <div className="mt-4">{props.children}</div>
        <D.Close
          aria-label="Close"
          className="absolute top-1 right-1 flex size-11 items-center sm:top-2.5 sm:right-2.5 sm:size-8 justify-center rounded-md hover:bg-muted"
        >
          <X className="size-4" />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}
