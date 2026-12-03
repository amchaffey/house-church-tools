import { Toaster as Sonner, toast } from 'sonner';

/** Mount <Toaster /> once (the web shell does). Call `toast('Saved')` or `toast('Removed', { action: { label: 'Undo', onClick } })`. */
export function Toaster() {
  return (
    <Sonner
      position="bottom-center"
      toastOptions={{ classNames: { toast: '!bg-card !text-foreground !border !border-border !rounded-lg' } }}
    />
  );
}
export { toast };
