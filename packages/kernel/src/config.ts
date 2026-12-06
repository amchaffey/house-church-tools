import { createHmac } from 'node:crypto';
import { z } from 'zod';

export const DEV_APP_SECRET = 'dev-only-secret-change-me-please-0123456789';
const opt = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

export const EnvSchema = z.object({
  DATABASE_URL: z.string().default('postgres://postgres@localhost:5432/hct'),
  APP_URL: z.string().default('http://localhost:5173'),
  PORT: z.coerce.number().default(3000),
  APP_SECRET: z.string().min(16).default(DEV_APP_SECRET),
  DEVELOPER_EMAIL: opt,
  CHURCH_ADMIN_EMAIL: opt,
  GOOGLE_CLIENT_ID: opt,
  GOOGLE_CLIENT_SECRET: opt,
  SMTP_HOST: opt,
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: opt,
  SMTP_PASS: opt,
  SMTP_FROM: opt,
  WAKE_SECRET: opt,
  // Problem reports become GitHub issues through a GitHub App. All four unset = reports are saved in the app only.
  GITHUB_APP_ID: opt,
  GITHUB_APP_PRIVATE_KEY: opt,
  GITHUB_APP_INSTALLATION_ID: opt,
  GITHUB_REPO: opt,
  /** Short git commit of this build (Docker build arg GIT_SHA). Missing shows as "dev". */
  GIT_SHA: opt,
  NODE_ENV: z.string().default('development'),
});
export type Env = z.infer<typeof EnvSchema>;

/** Production refuses to boot with a weak or missing secret, or without the URLs the app cannot work without. */
export function assertProductionEnv(env: Env, src: Record<string, string | undefined>) {
  const problems: string[] = [];
  if (env.APP_SECRET === DEV_APP_SECRET || !src.APP_SECRET)
    problems.push('APP_SECRET must be set to a private random value (not the development default)');
  else if (Buffer.byteLength(env.APP_SECRET) < 32) problems.push('APP_SECRET must be at least 32 bytes');
  if (!src.APP_URL) problems.push('APP_URL is required (the public https URL)');
  if (!env.WAKE_SECRET) problems.push('WAKE_SECRET is required (the hourly wake-up and its sweeps depend on it)');
  if (problems.length) throw new Error(`Refusing to start in production:\n - ${problems.join('\n - ')}`);
}

export const loadEnv = (src: Record<string, string | undefined> = process.env): Env => {
  const env = EnvSchema.parse(src);
  if (env.NODE_ENV === 'production') assertProductionEnv(env, src);
  return env;
};

/** Signed action links use their own key, derived from APP_SECRET, so a link token can never be confused with another use of the secret. */
export const deriveLinkKey = (appSecret: string) => createHmac('sha256', appSecret).update('hct-links').digest('hex');
