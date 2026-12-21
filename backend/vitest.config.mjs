import { defineConfig } from 'vitest/config';

/**
 * Backend test configuration.
 * Each test file runs in its own process, so temporary data is not shared between files.
 */
export default defineConfig({
  test: {
    include: ['__tests__/**/*.test.js'],
    environment: 'node',
    // Environment variables for tests only - tests do not depend on .env
    env: {
      NODE_ENV: 'test', // no morgan logging
      JWT_SECRET: 'test-secret-only-for-automated-tests-0123456789', // never a real secret
    },
    silent: 'passed-only', // console output shows only for failing tests
  },
});
