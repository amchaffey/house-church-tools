import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/tests/**/*.test.{ts,tsx}',
      'modules/*/tests/**/*.test.{ts,tsx}',
      'docs/example-module/*/tests/**/*.test.ts',
      'apps/*/tests/**/*.test.ts',
    ],
    environment: 'node',
  },
});
