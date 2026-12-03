import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/cn.ts';

/**
 * Tool icon: rounded square tinted with the hue; the glyph is drawn twice like stained-glass
 * leading: a dark lead outline (stroke 3.8) under the hue stroke (2.3).
 */
export function ToolIcon(props: { hue: string; icon: LucideIcon; size?: number; className?: string }) {
  const size = props.size ?? 40;
  const Icon = props.icon;
  const glyph = Math.round(size * 0.6);
  return (
    <span
      aria-hidden
      className={cn('relative inline-flex shrink-0 items-center justify-center', props.className)}
      style={{ width: size, height: size, borderRadius: size >= 40 ? 10 : 8, background: `var(--hue-${props.hue}-tint)` }}
    >
      <Icon
        className="absolute"
        width={glyph}
        height={glyph}
        strokeWidth={3.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ color: 'var(--leadline)' }}
      />
      <Icon
        className="absolute"
        width={glyph}
        height={glyph}
        strokeWidth={2.3}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ color: `color-mix(in srgb, var(--hue-${props.hue}) 85%, white)` }}
      />
    </span>
  );
}
