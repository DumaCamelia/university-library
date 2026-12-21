import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);

describe('userService', () => {
  const { dataDir, cleanup } = createTestApp(); // sets DATA_DIR before the service loads the data layer
  const { isValidEmail, validatePassword, saveUser } = require('../services/userService.js');
  const { verifyCredentials } = require('../services/authService.js');
  afterAll(() => cleanup());

  it('validates the e-mail format', () => {
    expect(isValidEmail('ana@example.com')).toBe(true);
    expect(['ana', 'ana@', '@example.com', 'a b@example.com'].some(isValidEmail)).toBe(false);
  });

  it('requires at least 15 characters and at most 72 bytes', () => {
    expect(validatePassword('short')).toMatch(/minimum is 15/);
    expect(validatePassword('a'.repeat(15))).toBeNull();
    expect(validatePassword('€'.repeat(25))).toMatch(/72 bytes/); // 25 x 3 bytes = 75
  });

  it('creates an account that can log in, then updates it for the same e-mail', async () => {
    const created = await saveUser({ email: 'Ana@Example.com', name: 'Ana', role: 'student', password: 'first-password-123' });
    expect(created).toMatchObject({ created: true, user: { id: 1, email: 'ana@example.com', role: 'student' } });
    expect(await verifyCredentials('ana@example.com', 'first-password-123')).not.toBeNull();

    const other = await saveUser({ email: 'bob@example.com', name: 'Bob', role: 'librarian', password: 'bobs-password-1234' });
    expect(other.user.id).toBe(2);

    const updated = await saveUser({ email: 'ana@example.com', name: 'Ana P.', role: 'librarian', password: 'second-password-45' });
    expect(updated).toMatchObject({ created: false, user: { id: 1, name: 'Ana P.', role: 'librarian' } });
    expect(await verifyCredentials('ana@example.com', 'first-password-123')).toBeNull();
    expect(await verifyCredentials('ana@example.com', 'second-password-45')).not.toBeNull();
  });
});

describe('scripts/create-user.js', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'library-script-'));
  afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

  // Runs the real script, with the password typed through redirected input
  const run = (args, input = '') =>
    spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/create-user.js'), ...args], {
      input,
      encoding: 'utf8',
      env: { ...process.env, DATA_DIR: dataDir },
    });

  it('prints the usage and exits with 1 for a wrong role or e-mail', () => {
    const wrongRole = run(['admin', 'ana@example.com']);
    expect(wrongRole.status).toBe(1);
    expect(wrongRole.stderr).toMatch(/Usage: npm run create-user/);
    expect(run(['student', 'not-an-email']).status).toBe(1);
    expect(existsSync(join(dataDir, 'users.json'))).toBe(false);
  });

  it('rejects a short password and passwords that do not match', () => {
    expect(run(['student', 'ana@example.com'], 'short\nshort\n').stderr).toMatch(/minimum is 15/);
    const mismatch = run(['student', 'ana@example.com'], 'a-long-enough-password\nanother-long-password\n');
    expect(mismatch.status).toBe(1);
    expect(mismatch.stderr).toMatch(/do not match/);
    expect(existsSync(join(dataDir, 'users.json'))).toBe(false);
  });

  it('creates the account, stores only the hash and never prints the password', () => {
    const result = run(['librarian', 'Bob@Example.com', 'Bob Librarian'], 'a-long-enough-password\na-long-enough-password\n');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Account created: bob@example.com (librarian, id 1).');
    expect(result.stdout + result.stderr).not.toContain('a-long-enough-password');

    const [user] = JSON.parse(readFileSync(join(dataDir, 'users.json'), 'utf8')).users;
    expect(user).toMatchObject({ id: 1, email: 'bob@example.com', name: 'Bob Librarian', role: 'librarian' });
    expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(JSON.stringify(user)).not.toContain('a-long-enough-password');
  });

  it('updates the account when run again for the same e-mail', () => {
    const result = run(['student', 'bob@example.com'], 'another-long-password\nanother-long-password\n');
    expect(result.stdout).toContain('Account updated: bob@example.com (student, id 1).');
    expect(JSON.parse(readFileSync(join(dataDir, 'users.json'), 'utf8')).users).toHaveLength(1);
  });
});
