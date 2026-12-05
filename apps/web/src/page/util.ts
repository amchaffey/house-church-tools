/** Where a person lands after signing in: only paths on this site ("/joy/abc"), never another address. */
export function safeNext(next: unknown): string | undefined {
  if (typeof next !== 'string') return undefined;
  // Browsers drop tabs and newlines inside an address and read a backslash as a slash, so "/\t/evil.example" would become
  // "//evil.example" (another site): refuse control characters and backslashes outright, then check what is left.
  for (const ch of next) if (ch === '\\' || ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) return undefined;
  if (!next.startsWith('/') || next.startsWith('//')) return undefined;
  return next;
}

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
