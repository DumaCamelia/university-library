/**
 * Shared helpers for the API tests.
 * Each test file gets a temporary data directory (DATA_DIR),
 * so the real files in backend/data are never touched.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The application uses CommonJS, so it is loaded with require
const require = createRequire(import.meta.url);

/** Prepares DATA_DIR and loads the app (without app.listen). */
export const createTestApp = () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'library-test-'));
  process.env.DATA_DIR = dataDir;
  const app = require('../app.js');
  return { app, dataDir, cleanup: () => rmSync(dataDir, { recursive: true, force: true }) };
};
