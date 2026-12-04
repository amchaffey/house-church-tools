import type { Db } from '@hct/kernel-sdk';
import { church } from '@hct/kernel-sdk/db';

export const DEFAULT_TIMEZONE = 'America/Chicago';

/** The whole church's time zone. Every house church uses it. */
export async function churchTimezone(db: Db): Promise<string> {
  const [c] = await db.select({ timezone: church.timezone }).from(church).limit(1);
  return c?.timezone ?? DEFAULT_TIMEZONE;
}
