import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);

describe('authService', () => {
  const realSecret = process.env.JWT_SECRET;
  let cleanup;
  let service;
  let user;

  beforeAll(() => {
    const test = createTestApp(); // sets DATA_DIR before the service loads the data layer
    cleanup = test.cleanup;
    user = addUser(test.dataDir);
    service = require('../services/authService.js');
  });
  afterEach(() => {
    process.env.JWT_SECRET = realSecret;
    delete process.env.JWT_EXPIRES_IN;
  });
  afterAll(() => cleanup?.());

  it('getJwtSecret accepts a secret of at least 32 characters', () => {
    expect(service.getJwtSecret()).toBe(realSecret);
  });

  it.each([undefined, '', 'too-short'])('getJwtSecret rejects the secret %j', (secret) => {
    if (secret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = secret;
    expect(() => service.getJwtSecret()).toThrow(/JWT_SECRET/);
  });

  it('signAccessToken uses JWT_EXPIRES_IN', () => {
    process.env.JWT_EXPIRES_IN = '1h';
    const { expiresAt } = service.signAccessToken({ id: 7, role: 'student' });
    const minutes = (new Date(expiresAt).getTime() - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  it('verifyCredentials returns the user only for the right password', async () => {
    expect((await service.verifyCredentials('ANA@example.com ', user.password)).id).toBe(user.id);
    expect(await service.verifyCredentials(user.email, 'nope')).toBeNull();
    expect(await service.verifyCredentials('nobody@example.com', 'nope')).toBeNull();
  });

  it('toPublicUser never exposes the password hash', () => {
    expect(service.toPublicUser(user)).toEqual({ id: 1, name: user.name, email: user.email, role: 'student' });
  });
});
