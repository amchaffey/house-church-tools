import { ArrowLeft, House, LogOut, User, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { UiLink } from '../provider.tsx';
import { Avatar } from './avatar.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu.tsx';
import { ThemeToggle } from './theme-toggle.tsx';
import { ToolIcon } from './tool-icon.tsx';

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-lg bg-primary text-primary-foreground"
      style={{ width: size, height: size, borderRadius: 8 }}
    >
      <House style={{ width: size * 0.6, height: size * 0.6 }} strokeWidth={2} />
    </span>
  );
}

export interface AppTopBarProps {
  communityName?: string;
  /** On tool pages: back arrow + ToolIcon + name, all linking to the dashboard. */
  tool?: { hue: string; icon: LucideIcon; label: string };
  user: { id: string; name: string; email: string; isDeveloper?: boolean };
  onSignOut: () => void;
  /** Where "My profile" goes (People module). */
  profileHref?: string;
  developerHref?: string;
  /** Extra account menu items between My profile and Developer (e.g. Password and sign-in). */
  /** Buttons shown just before the theme button (the shell puts the Help button here). */
  actions?: ReactNode;
  /** An item is a link (`to`) or an action (`onSelect`, e.g. open a dialog). */
  extraItems?: { key: string; label: string; to?: string; onSelect?: () => void; icon: LucideIcon }[];
}

/** 56px white sticky top bar. Dashboard: logo + community. Tool page: logo, back arrow, 28px ToolIcon, tool name. */
export function AppTopBar(props: AppTopBarProps) {
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-3 border-b bg-card px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <UiLink to="/" className="flex items-center gap-2" aria-label="Dashboard">
          <Logo />
          <span className={props.tool ? 'hidden font-semibold sm:inline' : 'font-semibold'}>{props.communityName ?? 'House Church'}</span>
        </UiLink>
        {props.tool ? (
          <UiLink
            to="/"
            className="flex min-w-0 items-center gap-2 rounded-md py-1 pr-2 hover:bg-muted"
            aria-label={`Back to dashboard from ${props.tool.label}`}
          >
            <ArrowLeft className="size-4 text-muted-foreground" />
            <ToolIcon hue={props.tool.hue} icon={props.tool.icon} size={28} />
            <span className="truncate font-semibold">{props.tool.label}</span>
          </UiLink>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Account menu" className="rounded-full">
            <Avatar person={{ id: props.user.id, name: props.user.name }} size={32} />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>
              <div>Signed in as</div>
              <div className="font-medium text-foreground">{props.user.name}</div>
              <div className="break-all">{props.user.email}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <UiLink to={props.profileHref ?? '/people/me'}>
                <User /> My profile
              </UiLink>
            </DropdownMenuItem>
            {props.extraItems?.map(({ key, label, to, onSelect, icon: Icon }) =>
              to ? (
                <DropdownMenuItem key={key} asChild>
                  <UiLink to={to}>
                    <Icon /> {label}
                  </UiLink>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem key={key} onSelect={onSelect}>
                  <Icon /> {label}
                </DropdownMenuItem>
              ),
            )}
            {props.user.isDeveloper ? (
              <DropdownMenuItem asChild>
                <UiLink to={props.developerHref ?? '/developer'}>
                  <Wrench /> Developer
                </UiLink>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={props.onSignOut}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {props.actions}
        <ThemeToggle />
      </div>
    </header>
  );
}
