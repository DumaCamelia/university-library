import { createRequire } from 'node:module';
import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const jwt = require('jsonwebtoken');
const { authenticate, requireRole } = require('../middleware/auth.js');
const { errorHandler } = require('../middleware/errors.js');
const { signAccessToken } = require('../services/authService.js');

const student = addUser(dataDir, { id: 1, email: 'ana@example.com', role: 'student' });
const librarian = addUser(dataDir, { id: 2, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const tokenFor = (user) => signAccessToken(user).token;

// A small app that only protects two routes, to test requireRole in isolation
const guarded = express();
guarded.get('/librarians-only', authenticate, requireRole('librarian'), (req, res) => res.json({ success: true }));
guarded.get('/anyone', authenticate, requireRole('student', 'librarian'), (req, res) => res.json({ success: true }));
guarded.use(errorHandler);

afterAll(() => cleanup());

describe('GET /api/auth/me', () => {
  it('returns the authenticated user, without the password hash', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${tokenFor(student)}`).expect(200);
    expect(res.body).toEqual({
      success: true,
      user: { id: 1, name: 'Ana Student', email: 'ana@example.com', role: 'student' },
    });
  });

  it('returns 401 without a token, with the WWW-Authenticate header', async () => {
    const res = await request(app).get('/api/auth/me').expect(401);
    expect(res.body).toEqual({ success: false, message: 'Authentication required' });
    expect(res.headers['www-authenticate']).toBe('Bearer realm="library"');
  });

  it('returns 401 for another authorization scheme', async () => {
    await request(app).get('/api/auth/me').set('Authorization', 'Basic abc').expect(401);
  });

  it('returns 401 for a garbage token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer not-a-token').expect(401);
    expect(res.body.message).toBe('Invalid token');
    expect(res.headers['www-authenticate']).toContain('invalid_token');
  });

  it('returns 401 for a token signed with another secret', async () => {
    const forged = jwt.sign({ sub: '2', role: 'librarian' }, 'another-secret-another-secret-123456', {
      issuer: 'university-library-api',
      audience: 'university-library',
    });
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);
  });

  it('returns 401 for a token with the wrong audience', async () => {
    const wrong = jwt.sign({ sub: '1', role: 'student' }, process.env.JWT_SECRET, {
      issuer: 'university-library-api',
      audience: 'another-app',
    });
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${wrong}`).expect(401);
  });

  it('returns 401 for an unsigned token ("alg": "none")', async () => {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
      sub: '2',
      role: 'librarian',
      iss: 'university-library-api',
      aud: 'university-library',
    })}.`;
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${unsigned}`).expect(401);
  });

  it('returns 401 with a specific message for an expired token', async () => {
    const expired = jwt.sign({ sub: '1', role: 'student' }, process.env.JWT_SECRET, {
      expiresIn: -10,
      issuer: 'university-library-api',
      audience: 'university-library',
    });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);
    expect(res.body.message).toBe('Session expired. Please log in again.');
  });

  it('returns 401 when the account no longer exists', async () => {
    const ghost = tokenFor({ id: 999, role: 'student' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${ghost}`).expect(401);
    expect(res.body.message).toBe('The account no longer exists');
  });

  it('uses the CURRENT role from the file, not the one inside the token', async () => {
    const promoted = tokenFor({ id: 1, role: 'librarian' }); // the token claims "librarian"
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${promoted}`).expect(200);
    expect(res.body.user.role).toBe('student');
  });
});

describe('requireRole', () => {
  it('lets the right role through', async () => {
    await request(guarded).get('/librarians-only').set('Authorization', `Bearer ${tokenFor(librarian)}`).expect(200);
  });

  it('returns 403 for another role', async () => {
    const res = await request(guarded).get('/librarians-only').set('Authorization', `Bearer ${tokenFor(student)}`).expect(403);
    expect(res.body).toEqual({ success: false, message: 'Forbidden - insufficient permissions' });
  });

  it('accepts any of the listed roles', async () => {
    await request(guarded).get('/anyone').set('Authorization', `Bearer ${tokenFor(student)}`).expect(200);
    await request(guarded).get('/anyone').set('Authorization', `Bearer ${tokenFor(librarian)}`).expect(200);
  });

  it('returns 401, not 403, when there is no token', async () => {
    await request(guarded).get('/librarians-only').expect(401);
  });
});
