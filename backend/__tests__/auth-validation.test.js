import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers.js';

const { app, cleanup } = createTestApp();
afterAll(() => cleanup());

// NOTE: the login limiter allows 5 failures per file run, so this file makes only 4.
describe('POST /api/auth/login - input validation', () => {
  it('returns 400 when the body is missing', async () => {
    const res = await request(app).post('/api/auth/login').expect(400);
    expect(res.body).toEqual({ success: false, message: 'Email and password are required' });
  });

  it('returns 400 when the e-mail is not a string (NoSQL-style injection attempt)', async () => {
    await request(app)
      .post('/api/auth/login')
      .send({ email: { $ne: null }, password: 'x' })
      .expect(400);
  });

  it('returns 400 when the password is empty', async () => {
    await request(app).post('/api/auth/login').send({ email: 'ana@example.com', password: '' }).expect(400);
  });

  it('returns 400 when the password is longer than 72 bytes', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ana@example.com', password: 'a'.repeat(73) })
      .expect(400);
    expect(res.body.success).toBe(false);
  });
});
