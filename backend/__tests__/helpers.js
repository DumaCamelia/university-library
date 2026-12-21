/**
 * Shared helpers for the API tests.
 * Each test file gets a temporary data directory (DATA_DIR),
 * so the real files in backend/data are never touched.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/**
 * Writes a user into the temporary users.json (the accounts script comes later).
 * A low bcrypt cost keeps the tests fast.
 * @returns {object} the user, plus the clear password under `password`
 */
export const addUser = (dataDir, { id = 1, name = 'Ana Student', email = 'ana@example.com', role = 'student', password = 'correct-password' } = {}) => {
  const bcrypt = require('bcryptjs');
  const user = { id, name, email, passwordHash: bcrypt.hashSync(password, 4), role };
  const file = join(dataDir, 'users.json');
  const users = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).users : [];
  writeFileSync(file, JSON.stringify({ users: [...users, user] }, null, 2));
  return { ...user, password };
};
