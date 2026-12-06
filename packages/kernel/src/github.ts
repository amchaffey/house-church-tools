import type { Env } from './config.ts';

/**
 * A small GitHub App client for creating issues, with no dependency. It signs a short-lived RS256 token (JWT) with the app's
 * private key, trades it for a 1-hour installation token, and caches that token until 5 minutes before it expires.
 */

const b64url = (data: Uint8Array | string) =>
  Buffer.from(typeof data === 'string' ? new TextEncoder().encode(data) : data)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const derLength = (n: number) => {
  if (n < 128) return Uint8Array.of(n);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
};
const der = (tag: number, ...parts: Uint8Array[]) => {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const head = derLength(len);
  const out = new Uint8Array(1 + head.length + len);
  out[0] = tag;
  out.set(head, 1);
  let at = 1 + head.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** The DER bytes of a PEM private key, as PKCS#8 (what Web Crypto imports). GitHub hands out PKCS#1 ("BEGIN RSA PRIVATE KEY"), which is wrapped here. */
export function pemToPkcs8(pem: string): Uint8Array {
  // A secret set through a shell often carries literal "\n" instead of real line breaks.
  const text = pem.replace(/\\n/g, '\n');
  const m = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(text);
  if (!m) throw new Error('GITHUB_APP_PRIVATE_KEY is not a PEM private key');
  const bytes = new Uint8Array(Buffer.from(m[2]!.replace(/\s+/g, ''), 'base64'));
  if (m[1] === 'PRIVATE KEY') return bytes;
  if (m[1] !== 'RSA PRIVATE KEY') throw new Error(`Unsupported key type "${m[1]}" (use an RSA key)`);
  // PrivateKeyInfo ::= SEQUENCE { version 0, AlgorithmIdentifier { rsaEncryption, NULL }, OCTET STRING (the PKCS#1 key) }
  const rsaEncryptionOid = Uint8Array.of(0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01);
  return der(0x30, Uint8Array.of(0x02, 0x01, 0x00), der(0x30, rsaEncryptionOid, Uint8Array.of(0x05, 0x00)), der(0x04, bytes));
}

/** `<header>.<payload>.<signature>` valid for 9 minutes (GitHub allows 10), issued 60 seconds in the past to allow for clock drift. */
export async function signAppJwt(appId: string, privateKeyPem: string, nowMs = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    new Uint8Array(pemToPkcs8(privateKeyPem)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const now = Math.floor(nowMs / 1000);
  const input = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: appId }))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input));
  return `${input}.${b64url(new Uint8Array(sig))}`;
}

export interface GithubIssueInput {
  title: string;
  body: string;
  labels: string[];
}

export interface GithubClient {
  /** True when all four GITHUB_* settings are present. */
  readonly configured: boolean;
  readonly repo: string | null;
  /** Gives up after 5 seconds unless a `signal` says otherwise. */
  createIssue(issue: GithubIssueInput, opts?: { signal?: AbortSignal }): Promise<{ number: number }>;
  /**
   * Creates each label once per process. A label that already exists (422) is fine; other failures are logged and skipped.
   * Resolves to the names of the labels that exist now (created or already there), so a caller only remembers those.
   */
  ensureLabels(labels: { name: string; color: string; description?: string }[], opts?: { signal?: AbortSignal }): Promise<string[]>;
  /** The number of an issue labelled `feedback`, updated since `since`, whose body contains `marker` (first 100 only), or null. */
  findIssueByMarker(marker: string, since: Date, opts?: { signal?: AbortSignal }): Promise<number | null>;
}

export function createGithubClient(
  env: Pick<Env, 'GITHUB_APP_ID' | 'GITHUB_APP_PRIVATE_KEY' | 'GITHUB_APP_INSTALLATION_ID' | 'GITHUB_REPO'>,
  deps: { fetch?: typeof fetch; now?: () => number } = {},
): GithubClient {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const { GITHUB_APP_ID: appId, GITHUB_APP_PRIVATE_KEY: pem, GITHUB_APP_INSTALLATION_ID: installId, GITHUB_REPO: repo } = env;
  const configured = !!(appId && pem && installId && repo);
  let cached: { token: string; refreshAt: number } | null = null;
  const labelsDone = new Set<string>();

  const headers = (auth: string) => ({
    Authorization: `Bearer ${auth}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'house-church-tools',
    'Content-Type': 'application/json',
  });

  async function installationToken(signal?: AbortSignal): Promise<string> {
    if (cached && now() < cached.refreshAt) return cached.token;
    const jwt = await signAppJwt(appId!, pem!, now());
    const res = await doFetch(`https://api.github.com/app/installations/${installId}/access_tokens`, {
      method: 'POST',
      headers: headers(jwt),
      signal,
    });
    if (!res.ok) throw new Error(`GitHub token request failed (${res.status})`);
    const j = (await res.json()) as { token: string; expires_at: string };
    cached = { token: j.token, refreshAt: Date.parse(j.expires_at) - 5 * 60 * 1000 };
    return j.token;
  }

  return {
    configured,
    repo: repo ?? null,
    async createIssue(issue, opts) {
      if (!configured) throw new Error('GitHub is not set up');
      const signal = opts?.signal ?? AbortSignal.timeout(5000);
      const token = await installationToken(signal);
      const res = await doFetch(`https://api.github.com/repos/${repo}/issues`, {
        method: 'POST',
        headers: headers(token),
        body: JSON.stringify(issue),
        signal,
      });
      if (res.status === 401) cached = null;
      if (!res.ok) throw new Error(`GitHub issue request failed (${res.status})`);
      const j = (await res.json()) as { number: number };
      return { number: j.number };
    },
    async ensureLabels(labels, opts) {
      if (!configured) return [];
      const have = () => labels.filter((l) => labelsDone.has(l.name)).map((l) => l.name);
      for (const l of labels) {
        if (labelsDone.has(l.name)) continue;
        try {
          const signal = opts?.signal ?? AbortSignal.timeout(5000);
          const token = await installationToken(signal);
          const res = await doFetch(`https://api.github.com/repos/${repo}/labels`, {
            method: 'POST',
            headers: headers(token),
            body: JSON.stringify({ name: l.name, color: l.color, description: l.description ?? '' }),
            signal,
          });
          if (res.ok || res.status === 422) labelsDone.add(l.name);
          else console.warn(`[feedback] label "${l.name}" not created (${res.status})`);
        } catch (e) {
          console.warn(`[feedback] label "${l.name}" not created`, e);
          return have(); // network trouble: try again with the next report
        }
      }
      return have();
    },
    async findIssueByMarker(marker, since, opts) {
      if (!configured) return null;
      const signal = opts?.signal ?? AbortSignal.timeout(5000);
      const token = await installationToken(signal);
      const qs = new URLSearchParams({ state: 'all', labels: 'feedback', since: since.toISOString(), per_page: '100' });
      const res = await doFetch(`https://api.github.com/repos/${repo}/issues?${qs}`, { headers: headers(token), signal });
      if (res.status === 401) cached = null;
      if (!res.ok) throw new Error(`GitHub issue search failed (${res.status})`);
      const list = (await res.json()) as { number: number; body?: string | null; pull_request?: unknown }[];
      return list.find((i) => !i.pull_request && (i.body ?? '').includes(marker))?.number ?? null;
    },
  };
}
