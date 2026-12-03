import { z } from 'zod';

const opt = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

export const EnvSchema = z.object({
  DATABASE_URL: z.string().default('postgres://postgres@localhost:5432/hct'),
  APP_URL: z.string().default('http://localhost:5173'),
  PORT: z.coerce.number().default(3000),
  APP_SECRET: z.string().min(16).default('dev-only-secret-change-me-please-0123456789'),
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
  NODE_ENV: z.string().default('development'),
});
export type Env = z.infer<typeof EnvSchema>;

export const loadEnv = (src: Record<string, string | undefined> = process.env): Env => EnvSchema.parse(src);
