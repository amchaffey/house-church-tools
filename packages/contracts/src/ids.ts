/** UUIDv7 (RFC 9562), generated in app code so it works on PostgreSQL 16 and 18. */
let lastMs = 0;
let seq = 0;

export function uuidv7(now: number = Date.now()): string {
  // Keep ids strictly increasing within one process, even in the same millisecond.
  if (now <= lastMs) {
    now = lastMs;
    seq = (seq + 1) & 0xfff;
    if (seq === 0) now = ++lastMs;
  } else {
    seq = 0;
  }
  lastMs = now;
  const rnd = new Uint8Array(10);
  crypto.getRandomValues(rnd);
  const b = new Uint8Array(16);
  // 48-bit big-endian unix ms
  const hi = Math.floor(now / 0x1_0000_0000);
  const lo = now >>> 0;
  b[0] = (hi >>> 8) & 0xff;
  b[1] = hi & 0xff;
  b[2] = (lo >>> 24) & 0xff;
  b[3] = (lo >>> 16) & 0xff;
  b[4] = (lo >>> 8) & 0xff;
  b[5] = lo & 0xff;
  // version 7 + 12-bit counter (rand_a)
  b[6] = 0x70 | ((seq >>> 8) & 0x0f);
  b[7] = seq & 0xff;
  // variant 10 + 62 random bits (rand_b)
  b[8] = 0x80 | ((rnd[0] ?? 0) & 0x3f);
  for (let i = 1; i < 8; i++) b[8 + i] = rnd[i] ?? 0;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Extract the creation time from a UUIDv7. */
export function uuidv7Time(id: string): Date {
  const hex = id.replace(/-/g, '').slice(0, 12);
  return new Date(Number.parseInt(hex, 16));
}
