import { CircleHelp } from 'lucide-react';
import { useHelp } from './HelpProvider.tsx';

/** The `?` button for top bars. Opens the Help sheet. */
export function HelpButton() {
  const { openHelp } = useHelp();
  return (
    <button
      type="button"
      aria-label="Help"
      title="Help (press ?)"
      onClick={() => openHelp()}
      className="grid size-9 shrink-0 place-items-center rounded-md border bg-card text-foreground transition hover:bg-muted active:scale-95"
    >
      <CircleHelp className="size-4" />
    </button>
  );
}
