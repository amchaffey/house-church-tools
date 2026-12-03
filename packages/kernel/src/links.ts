import { createHmac, timingSafeEqual } from 'node:crypto';
import type { LinksService, VerifiedLink } from '@hct/kernel-sdk';

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** Signed single-purpose links. No expiry; not a login. */
export function createLinks(secret: string, appUrl: string, moduleId: string): LinksService {
  return {
    create({ action, personId, item, data }) {
      const payload = b64(JSON.stringify({ m: moduleId, a: action, p: personId, i: item ?? null, d: data ?? null }));
      const sig = b64(createHmac('sha256', secret).update(payload).digest());
      const token = `${payload}.${sig}`;
      return { token, url: `${appUrl.replace(/\/$/, '')}/a/${token}` };
    },
    verify: (token, expect) => verifyLink(secret, token, expect),
  };
}

export function verifyLink(secret: string, token: string, expect?: { action?: string }): VerifiedLink | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const good = createHmac('sha256', secret).update(payload).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== good.length || !timingSafeEqual(given, good)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      m: string;
      a: string;
      p: string;
      i: string | null;
      d: Record<string, unknown> | null;
    };
    if (typeof p.m !== 'string' || typeof p.a !== 'string' || typeof p.p !== 'string') return null;
    if (expect?.action && p.a !== expect.action) return null;
    return { module: p.m, action: p.a, personId: p.p, item: p.i, data: p.d };
  } catch {
    return null;
  }
}
