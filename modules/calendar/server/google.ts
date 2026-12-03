import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const SCOPES = 'https://www.googleapis.com/auth/calendar openid email';

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}
export const googleConfig = (): GoogleConfig | null => {
  const clientId = process.env.CALENDAR_GOOGLE_CLIENT_ID ?? process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.CALENDAR_GOOGLE_CLIENT_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
};
export const redirectUri = () => `${(process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, '')}/calendar/oauth`;

const key = () =>
  createHash('sha256')
    .update(process.env.APP_SECRET ?? 'dev')
    .digest();
export function encrypt(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split('.').map((x) => Buffer.from(x, 'base64url')) as [Buffer, Buffer, Buffer];
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

export function authUrl(cfg: GoogleConfig, state: string) {
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function exchangeCode(cfg: GoogleConfig, code: string, f: typeof fetch = fetch) {
  const r = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
    }),
  });
  const j = (await r.json()) as { refresh_token?: string; id_token?: string; error_description?: string };
  if (!r.ok || !j.refresh_token)
    throw new Error(j.error_description ?? 'Google did not return a refresh token. Remove the app from the account and connect again.');
  let email = 'unknown';
  try {
    email = (JSON.parse(Buffer.from((j.id_token ?? '').split('.')[1] ?? '', 'base64url').toString()) as { email?: string }).email ?? email;
  } catch {}
  return { refreshToken: j.refresh_token, email };
}

export interface GoogleEventBody {
  summary: string;
  location?: string;
  description?: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  attendees?: { email: string }[];
  extendedProperties: { private: Record<string, string> };
}
export interface CalendarApi {
  listCalendars(): Promise<{ id: string; name: string; primary: boolean }[]>;
  createCalendar(name: string, timeZone: string): Promise<string>;
  findByKey(calendarId: string, key: string): Promise<string | null>;
  insert(calendarId: string, body: GoogleEventBody, sendUpdates: 'all' | 'none'): Promise<string>;
  /** Returns false when the event no longer exists (so the caller recreates it). */
  patch(calendarId: string, eventId: string, body: GoogleEventBody, sendUpdates: 'all' | 'none'): Promise<boolean>;
  remove(calendarId: string, eventId: string, sendUpdates: 'all' | 'none'): Promise<void>;
}

/** Google Calendar REST over fetch, signed in as the church account with its refresh token. */
export function restApi(cfg: GoogleConfig, refreshToken: string, f: typeof fetch = fetch): CalendarApi {
  let token: { value: string; exp: number } | null = null;
  const access = async () => {
    if (token && token.exp > Date.now() + 30_000) return token.value;
    const r = await f('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const j = (await r.json()) as { access_token?: string; expires_in?: number; error?: string };
    if (!r.ok || !j.access_token) throw new Error(`Google sign-in failed (${j.error ?? r.status}). Connect the account again.`);
    token = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3000) * 1000 };
    return token.value;
  };
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await f(`https://www.googleapis.com/calendar/v3${path}`, {
      method,
      headers: { authorization: `Bearer ${await access()}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, ok: r.ok, json: text ? (JSON.parse(text) as Record<string, any>) : {} };
  };
  const fail = (what: string, r: { status: number; json: Record<string, any> }) =>
    new Error(`Google Calendar ${what} failed (${r.status}): ${r.json.error?.message ?? ''}`);
  const cal = (id: string) => encodeURIComponent(id);
  return {
    async listCalendars() {
      const r = await call('GET', '/users/me/calendarList?minAccessRole=writer');
      if (!r.ok) throw fail('list', r);
      return (r.json.items ?? []).map((c: any) => ({ id: c.id, name: c.summaryOverride ?? c.summary, primary: !!c.primary }));
    },
    async createCalendar(name, timeZone) {
      const r = await call('POST', '/calendars', { summary: name, timeZone });
      if (!r.ok) throw fail('create calendar', r);
      return r.json.id as string;
    },
    async findByKey(calendarId, key) {
      const r = await call(
        'GET',
        `/calendars/${cal(calendarId)}/events?privateExtendedProperty=${encodeURIComponent(`hct_key=${key}`)}&maxResults=1&showDeleted=false`,
      );
      if (!r.ok) throw fail('search', r);
      return (r.json.items?.[0]?.id as string | undefined) ?? null;
    },
    async insert(calendarId, body, sendUpdates) {
      const r = await call('POST', `/calendars/${cal(calendarId)}/events?sendUpdates=${sendUpdates}`, body);
      if (!r.ok) throw fail('create', r);
      return r.json.id as string;
    },
    async patch(calendarId, eventId, body, sendUpdates) {
      const r = await call('PATCH', `/calendars/${cal(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=${sendUpdates}`, body);
      if (r.status === 404 || r.status === 410) return false;
      if (!r.ok) throw fail('update', r);
      if (r.json.status === 'cancelled') return false;
      return true;
    },
    async remove(calendarId, eventId, sendUpdates) {
      const r = await call('DELETE', `/calendars/${cal(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=${sendUpdates}`);
      if (!r.ok && r.status !== 404 && r.status !== 410) throw fail('delete', r);
    },
  };
}
