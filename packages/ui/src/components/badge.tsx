import { type VariantProps, cva } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '../lib/cn.ts';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[13px] font-medium leading-[18px]', {
  variants: {
    variant: {
      default: 'bg-muted text-foreground',
      accent: 'bg-accent text-primary',
      warning: 'bg-warning-bg text-warning',
      success: 'bg-success-bg text-success',
      destructive: 'bg-destructive/10 text-destructive',
      outline: 'border text-muted-foreground',
    },
  },
  defaultVariants: { variant: 'default' },
});

/** Pill/chip. Pass `hue` for a tool-coloured badge. */
export function Badge({
  className,
  variant,
  hue,
  ...props
}: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants> & { hue?: string }) {
  return (
    <span
      className={cn(badgeVariants({ variant }), className)}
      style={hue ? { background: `var(--hue-${hue}-tint)`, color: `var(--hue-${hue})` } : undefined}
      {...props}
    />
  );
}
export const Chip = Badge;
