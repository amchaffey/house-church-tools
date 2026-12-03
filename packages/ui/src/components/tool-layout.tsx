import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';
import { UiLink, useUi } from '../provider.tsx';

export interface SidebarItem {
  key: string;
  label: string;
  /** Absolute app path, e.g. '/people/households' */
  to: string;
  icon?: LucideIcon;
  /** Mark active only on exact path match (use for index items). Default: prefix match. */
  exact?: boolean;
}

function isActive(item: SidebarItem, path: string) {
  const p = path.replace(/\/+$/, '') || '/';
  const t = item.to.replace(/\/+$/, '') || '/';
  return item.exact ? p === t : p === t || p.startsWith(`${t}/`);
}

/**
 * The tool page frame. Desktop (>=1024px): tool-owned 232px sidebar on the page background with the
 * uppercase tool name as header; active item gets a muted background and a 3px marker in the tool hue.
 * Phones: the same items become a tab strip under the top bar. No `items` = no sidebar.
 * The dashboard never uses this; there is no global tool rail.
 */
export function ToolLayout(props: { toolName: string; hue: string; items?: SidebarItem[]; children: ReactNode; className?: string }) {
  const { currentPath } = useUi();
  const items = props.items ?? [];
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1">
      {items.length > 0 ? (
        <aside className="sticky top-14 hidden h-[calc(100vh-56px)] w-[232px] shrink-0 flex-col gap-1 overflow-y-auto px-3 py-6 lg:flex">
          <div className="px-3 pb-2 text-[12px] font-semibold tracking-wider text-muted-foreground uppercase">{props.toolName}</div>
          {items.map((item) => {
            const active = isActive(item, currentPath);
            const Icon = item.icon;
            return (
              <UiLink
                key={item.key}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-9 items-center gap-2 rounded-md px-3 text-[15px] hover:bg-muted/70',
                  active && 'bg-muted font-medium',
                )}
              >
                {active ? (
                  <span
                    className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full"
                    style={{ background: `var(--hue-${props.hue})` }}
                  />
                ) : null}
                {Icon ? <Icon className="size-[18px] text-muted-foreground" strokeWidth={1.75} /> : null}
                {item.label}
              </UiLink>
            );
          })}
        </aside>
      ) : null}
      <div className="min-w-0 flex-1">
        {items.length > 0 ? (
          <nav className="flex gap-1 overflow-x-auto border-b px-4 pt-2 sm:px-6 lg:hidden" aria-label={props.toolName}>
            {items.map((item) => {
              const active = isActive(item, currentPath);
              return (
                <UiLink
                  key={item.key}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    '-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2.5 text-[15px] text-muted-foreground',
                    active && 'font-medium text-foreground',
                  )}
                  style={active ? { borderBottomColor: `var(--hue-${props.hue})` } : undefined}
                >
                  {item.label}
                </UiLink>
              );
            })}
          </nav>
        ) : null}
        <main className={cn('mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8', props.className)}>{props.children}</main>
      </div>
    </div>
  );
}
