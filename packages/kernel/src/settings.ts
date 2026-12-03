import type { Db, SettingsService } from '@hct/kernel-sdk';
import { and, eq, setting } from '@hct/kernel-sdk/db';
import { z } from 'zod';

export async function readSettingRow(db: Db, module: string, communityId: string): Promise<Record<string, unknown>> {
  const [r] = await db
    .select()
    .from(setting)
    .where(and(eq(setting.module, module), eq(setting.communityId, communityId)));
  return r?.value ?? {};
}
export async function writeSettingRow(db: Db, module: string, communityId: string, value: Record<string, unknown>) {
  await db
    .insert(setting)
    .values({ module, communityId, value })
    .onConflictDoUpdate({ target: [setting.module, setting.communityId], set: { value, updatedAt: new Date() } });
}

export function createSettings(db: Db, module: string, communityId: string, schema: z.ZodType | undefined): SettingsService {
  const s = schema ?? z.object({}).loose();
  return {
    async get<T>() {
      return s.parse(await readSettingRow(db, module, communityId)) as T;
    },
    async set<T>(value: T) {
      const parsed = s.parse(value) as Record<string, unknown>;
      await writeSettingRow(db, module, communityId, parsed);
      return parsed as T;
    },
  };
}
