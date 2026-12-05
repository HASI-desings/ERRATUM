import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/fixtures/generate.ts'], environment: 'node', testTimeout: 120_000 },
});
