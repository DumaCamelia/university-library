import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);

// NOTE: the login limiter allows 5 failures per file run, so this file makes only 2.
describe('POST /api/auth/login - credentials', () => {
  const { app, dataDir, cleanup } = createTestApp();
  const student = addUser(dataDir, { id: 1, email: 'ana@example.com', role: 'student' });
  const librarian = addUser(dataDir, {
    id: 2,
    name: 'Bob Librarian',
    email: 'bob@example.com',
    role: 'librarian',
    password: 'librarian-pass',
  });

  afterAll(() => cleanup());

  it('returns a signed token and the public user data', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: student.email, password: student.password })
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.user).toEqual({ id: 1, name: 'Ana Student', email: 'ana@example.com', role: 'student' });
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');

    const jwt = require('jsonwebtoken');
    const payload = jwt.verify(res.body.token, process.env.JWT_SECRET, {
      issuer: 'university-library-api',
      audience: 'university-library',
    });
    expect(payload).toMatchObject({ sub: '1', role: 'student' });
    expect(new Date(res.body.expiresAt).getTime()).toBe(payload.exp * 1000);
  });

  it('accepts the e-mail in another letter case, and the librarian role', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: '  BOB@Example.com ', password: librarian.password })
      .expect(200);
    expect(res.body.user.role).toBe('librarian');
  });

  it('returns 401 with the same message for a wrong password and an unknown e-mail', async () => {
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: student.email, password: 'wrong-password' })
      .expect(401);
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'whatever' })
      .expect(401);

    expect(wrongPassword.body).toEqual({ success: false, message: 'Incorrect email or password' });
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });
});
