import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const { app, dataDir, cleanup } = createTestApp();
const user = addUser(dataDir);
afterAll(() => cleanup());

const login = (password) => request(app).post('/api/auth/login').send({ email: user.email, password });

describe('login attempts limit', () => {
  it('blocks the 6th failed attempt, even with the right password', async () => {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await login('wrong-password').expect(401);
    }
    // A successful login is not counted as a failure
    await login(user.password).expect(200);
    // The 5th failure is still answered normally...
    await login('wrong-password').expect(401);
    // ...and the next request is blocked
    const blocked = await login(user.password).expect(429);
    expect(blocked.body).toEqual({
      success: false,
      message: 'Too many login attempts. Try again in 15 minutes.',
    });
  });
});
