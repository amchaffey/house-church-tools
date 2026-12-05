/** Where a person lands after signing in: only paths on this site ("/h/joy/abc"), never another address. */
export function safeNext(next: unknown): string | undefined {
  if (typeof next !== 'string') return undefined;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\') || /[\r\n]/.test(next)) return undefined;
  return next;
}

export const pagePath = (slug: string) => `/h/${slug}`;
export const bubblePath = (slug: string, itemId: string) => `/h/${slug}/${itemId}`;
export const signInPath = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;
export const mapsSearchUrl = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;

const TOKEN_KEY = (itemId: string) => `hct-link:${itemId}`;
/** A signed link from `?t=` is kept for this tab so reloading the bubble still works. */
export const rememberLinkToken = (itemId: string, token: string) => {
  try {
    sessionStorage.setItem(TOKEN_KEY(itemId), token);
  } catch {
    // private mode: the link works until the page reloads
  }
};
export const recallLinkToken = (itemId: string): string | undefined => {
  try {
    return sessionStorage.getItem(TOKEN_KEY(itemId)) ?? undefined;
  } catch {
    return undefined;
  }
};
