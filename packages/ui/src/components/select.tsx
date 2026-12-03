import { Select as S } from 'radix-ui';
import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

export interface SelectOption {
  value: string;
  label: ReactNode;
}

/** Radix select with a simple options prop. Values must be non-empty strings. */
export function Select(props: {
  value?: string;
  onValueChange?: (v: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  'aria-label'?: string;
}) {
  return (
    <S.Root value={props.value} onValueChange={props.onValueChange} disabled={props.disabled}>
      <S.Trigger
        aria-label={props['aria-label']}
        className={cn(
          'flex h-10 w-full items-center justify-between gap-2 rounded-md border bg-card px-3 text-base data-[placeholder]:text-muted-foreground',
          props.className,
        )}
      >
        <S.Value placeholder={props.placeholder} />
        <S.Icon>
          <ChevronDown className="size-4 text-muted-foreground" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content
          position="popper"
          sideOffset={4}
          className="z-50 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border bg-card p-1 shadow-overlay"
        >
          <S.Viewport>
            {props.options.map((o) => (
              <S.Item
                key={o.value}
                value={o.value}
                className="relative flex h-9 cursor-pointer select-none items-center rounded-md pr-8 pl-3 text-[15px] outline-none data-[highlighted]:bg-muted"
              >
                <S.ItemText>{o.label}</S.ItemText>
                <S.ItemIndicator className="absolute right-2">
                  <Check className="size-4" />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
