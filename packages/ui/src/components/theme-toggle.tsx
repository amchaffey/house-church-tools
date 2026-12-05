import { Moon, Sun } from 'lucide-react';
import { cn } from '../lib/cn.ts';
import { setTheme, useTheme } from '../lib/theme.ts';

/**
 * Light/dark button: a moon in light mode, a sun in dark mode. Selecting it saves the choice (`localStorage['hct-theme']`).
 * Until then the app follows the device. `fixed` pins it top right (the house church page and sign-in, which have no top bar).
 */
export function ThemeToggle(props: { fixed?: boolean; className?: string }) {
  const { theme } = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  const label = `Switch to ${next} mode`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => setTheme(next)}
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-md border bg-card text-foreground transition hover:bg-muted active:scale-95',
        props.fixed && 'fixed top-3 right-3 z-30',
        props.className,
      )}
    >
      {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}
