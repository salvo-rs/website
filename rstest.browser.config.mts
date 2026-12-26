import { defineConfig } from '@rstest/core';

export default defineConfig({
  include: ['test/**/*.test.tsx'],
  exclude: ['codes/**', 'doc_build/**', 'node_modules/**'],
  browser: {
    enabled: true,
    provider: 'playwright',
  },
});
