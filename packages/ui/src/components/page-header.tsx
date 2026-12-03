import type { ReactNode } from 'react';

/** Title, optional one-line description, primary action right-aligned (full width under the title on phones). */
export function PageHeader(props: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-[24px] leading-[30px]">{props.title}</h1>
        {props.description ? <p className="mt-1 text-muted-foreground">{props.description}</p> : null}
      </div>
      {props.action ? <div className="shrink-0 [&>button]:w-full sm:[&>button]:w-auto">{props.action}</div> : null}
    </div>
  );
}
