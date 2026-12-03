import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => ({
  test: {
    include: [
      'packages/*/tests/**/*.test.{ts,tsx}',
      'modules/*/tests/**/*.test.{ts,tsx}',
      'docs/example-module/*/tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
      'tests/integration/**/*.test.{ts,tsx}',
    ],
    environment: 'node',
    // .env (DATABASE_URL, ...) for tests that use the local database; real environment variables win.
    env: { ...loadEnv(mode, process.cwd(), ''), ...(process.env as Record<string, string>) },
  },
}));
