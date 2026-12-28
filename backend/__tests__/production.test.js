import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { readData, writeData } = require('../data/store.js');
const { createFirstLibrarian } = require('../services/bootstrapService.js');

const HASH = bcrypt.hashSync('a-long-enough-password', 10);
const env = (extra = {}) => ({ LIBRARIAN_EMAIL: ' Boss@Library.edu ', LIBRARIAN_PASSWORD_HASH: HASH, ...extra });

afterAll(() => cleanup());

describe('createFirstLibrarian', () => {
  it('does nothing without the variables', () => {
    expect(createFirstLibrarian({})).toBeNull();
    expect(createFirstLibrarian({ LIBRARIAN_EMAIL: 'boss@library.edu' })).toBeNull();
    expect(readData('users')).toEqual([]);
  });

  it('refuses a value that is not a bcrypt hash (for example a clear password)', () => {
    expect(createFirstLibrarian(env({ LIBRARIAN_PASSWORD_HASH: 'a-long-enough-password' }))).toBeNull();
    expect(readData('users')).toEqual([]);
  });

  it('creates the librarian on an empty volume, with a normalized e-mail', () => {
    const librarian = createFirstLibrarian(env({ LIBRARIAN_NAME: 'Head Librarian' }));
    expect(librarian).toMatchObject({ id: 1, email: 'boss@library.edu', name: 'Head Librarian', role: 'librarian' });
    expect(readData('users')).toHaveLength(1);
  });

  it('can log in with the password behind the hash', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'boss@library.edu', password: 'a-long-enough-password' }).expect(200);
    expect(res.body.user.role).toBe('librarian');
  });

  it('never touches existing accounts', () => {
    expect(createFirstLibrarian(env({ LIBRARIAN_EMAIL: 'other@library.edu' }))).toBeNull();
    expect(readData('users').map((user) => user.email)).toEqual(['boss@library.edu']);
  });
});

describe('GET /api/health', () => {
  it('returns 503 when the catalog is missing, so the platform does not publish that version', async () => {
    const books = readData('books');
    writeData('books', []);
    const res = await request(app).get('/api/health').expect(503);
    expect(res.body).toEqual({ success: false, status: 'catalog missing' });
    writeData('books', books);
    await request(app).get('/api/health').expect(200);
  });
});

describe('TRUST_PROXY', () => {
  // The app reads the variable when it loads, so it runs in its own process
  const trustProxyOf = (value) => {
    const script = "process.env.DATA_DIR=process.argv[1];const app=require('./app');console.log(String(app.get('trust proxy')))";
    const result = spawnSync(process.execPath, ['-e', script, mkdtempSync(join(tmpdir(), 'library-proxy-'))], {
      cwd: join(import.meta.dirname, '..'),
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'test', TRUST_PROXY: value },
    });
    return result.stdout.trim();
  };

  it('is off by default and set to the number of proxies when the variable is set', () => {
    expect(trustProxyOf('')).toBe('false');
    expect(trustProxyOf('1')).toBe('1');
  });
});

describe('create-user --print-hash', () => {
  it('prints a bcrypt hash and saves no account', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'library-hash-'));
    const result = spawnSync(process.execPath, [join(import.meta.dirname, '../scripts/create-user.js'), '--print-hash'], {
      input: 'a-long-enough-password\na-long-enough-password\n',
      encoding: 'utf8',
      env: { ...process.env, DATA_DIR: tmp },
    });
    expect(result.status).toBe(0);
    // Piped input prints no line break after the prompts, so the hash is found with a pattern
    const hash = result.stdout.match(/\$2[aby]\$12\$[./A-Za-z0-9]{53}/)?.[0];
    expect(bcrypt.compareSync('a-long-enough-password', hash)).toBe(true);
    expect(result.stdout).not.toContain('Account created');
    rmSync(tmp, { recursive: true, force: true });
  });
});
