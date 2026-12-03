import { HUES } from '@hct/contracts';
import { cn } from '../lib/cn.ts';

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

const SIZES = { 24: 'size-6 text-[10px]', 32: 'size-8 text-xs', 40: 'size-10 text-sm', 64: 'size-16 text-xl' } as const;

/** Initials on a hue hashed from the person id (stable). */
export function Avatar(props: { person: { id: string; name: string }; size?: keyof typeof SIZES; className?: string }) {
  const hue = HUES[hash(props.person.id) % HUES.length];
  const initials = props.person.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold',
        SIZES[props.size ?? 32],
        props.className,
      )}
      style={{ background: `var(--hue-${hue}-tint)`, color: `var(--hue-${hue})` }}
    >
      {initials}
    </span>
  );
}
