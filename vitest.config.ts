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
    // Several test files run a Kernel against the same database and each Kernel drains the shared event outbox with only its own
    // modules, which would swallow events the cross-module flows in tests/integration wait for. Run files one at a time.
    fileParallelism: false,
    // .env (DATABASE_URL, ...) for tests that use the local database; real environment variables win.
    env: { ...loadEnv(mode, process.cwd(), ''), ...(process.env as Record<string, string>) },
  },
}));
