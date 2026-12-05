import { Logo, ThemeToggle } from '@hct/ui';
import type { ReactNode } from 'react';

/** Centered 400px card on the plain background: sign-in, invite, reset. No GlassBackdrop here (dashboard only). */
export function AuthCard(props: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <ThemeToggle fixed />
      <div className="w-full max-w-[400px] rounded-lg border bg-card p-6">
        <div className="mb-5 flex items-center gap-3">
          <Logo size={32} />
          <h1 className="text-[20px]">{props.title}</h1>
        </div>
        {props.children}
        {props.footer ? <div className="mt-4 text-center text-[13px] text-muted-foreground">{props.footer}</div> : null}
      </div>
    </div>
  );
}
