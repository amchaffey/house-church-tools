import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export function EmptyState(props: { icon?: LucideIcon; text: string; action?: ReactNode }) {
  const Icon = props.icon;
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed bg-card px-6 py-12 text-center">
      {Icon ? <Icon className="size-8 text-muted-foreground" strokeWidth={1.75} /> : null}
      <p className="max-w-sm text-muted-foreground">{props.text}</p>
      {props.action}
    </div>
  );
}
