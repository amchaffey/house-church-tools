import type { GrantRule, Hue, PageItem, PageViewer, SlotName, SlotProps } from '@hct/contracts';
import type { SidebarItem } from '@hct/ui';
import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { ReleaseMode } from '../types.ts';

export type { SidebarItem };

/** What GET /api/kernel `me` returns. */
export interface Me {
  user: {
    id: string;
    name: string;
    email: string;
    personId: string;
    communityId: string | null;
    communityName: string | null;
    /** Address of the house church page (/<slug>). */
    pageSlug: string | null;
    /** Holds any tool permission beyond the Everyone group's defaults: opens on the dashboard instead of the house church page. */
    hasTools: boolean;
    isDeveloper: boolean;
    isChurchAdmin: boolean;
    /** Holds `*` in the community. */
    isAdmin: boolean;
  };
  grants: GrantRule[];
  /** Modules the user can open right now (release + enabled + `<id>.access`). Developer also sees Develop/Test ones. */
  modules: { id: string; mode: ReleaseMode }[];
}

export interface RouteDef {
  /** Relative to /<module-id>: '/' , '/songs', '/songs/$songId'. `$param` segments are path params. */
  path: string;
  component: ComponentType;
  /** Extra permission needed to open this route (else "Not available"). */
  permission?: string;
  /** Validate/parse the query string. */
  validateSearch?: (search: Record<string, unknown>) => Record<string, unknown>;
}

export interface ModuleUi {
  tile: {
    hue: Hue;
    icon: LucideIcon;
    label: string;
    /** Live status line + optional count badge shown on the dashboard tile. */
    Status?: ComponentType;
  };
  routes: RouteDef[];
  /** Tool-owned sidebar. Static list, or a hook returning items (may call useQuery). Omit for no sidebar. */
  sidebar?: SidebarItem[] | (() => SidebarItem[]);
  /** Components rendered into other modules' slots. */
  slots?: { [K in SlotName]?: ComponentType<SlotProps<K>> };
  /** Pages for signed email links, by link action. They receive the verified link; write via your API (POST). */
  linkPages?: Record<string, ComponentType<LinkPageProps>>;
  /**
   * What a button your tool published to the house church page (`ctx.page.publish({ kind })`) opens. `Page` is the bubble at
   * /<slug>/<itemId>; `Status` (optional) renders the button's second line live (falls back to `item.subtitle`).
   * Bubbles call your `api.page(kind)` procedures through `createModuleApi`, passing `{ slug, itemId }`.
   */
  pageItems?: Record<string, { Page: ComponentType<PageItemProps>; Status?: ComponentType<PageItemProps> }>;
  /**
   * Help articles for this tool: `help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' })`. Each article is a Markdown file
   * (front matter: title, summary, routes, permission, audience, order) that the web build renders to HTML and indexes.
   * The shell shows them in the Help sheet and help center only to people who can open the tool. See docs/MODULE_GUIDE.md.
   */
  help?: Record<string, () => Promise<{ html: string }>>;
  /** Reserved for client-side contributions. Unused in the first pass. */
  provides?: Record<string, unknown>;
}

export interface LinkPageProps {
  token: string;
  link: { module: string; action: string; item: string | null; data: Record<string, unknown> | null; person: { id: string; name: string } };
  /** The recipient's house church name, for `<LandingFrame communityName=...>`. */
  communityName?: string | null;
}

export interface PageItemProps {
  item: PageItem;
  slug: string;
  viewer: PageViewer;
  /** The signed link from `?t=` on the bubble URL, when there is one (already sent with every module API call). */
  linkToken?: string;
}

export function defineModuleUi(ui: ModuleUi): ModuleUi {
  return ui;
}

/** A registered module UI: web `modules.ts` pairs the server module id with its UI. */
export interface RegisteredModuleUi {
  id: string;
  ui: ModuleUi;
}
