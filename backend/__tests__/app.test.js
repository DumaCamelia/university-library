import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp } from './helpers.js';

const { app, cleanup } = createTestApp();
afterAll(cleanup);

describe('API foundation', () => {
  it('GET /api/health returns 200', async () => {
    const res = await request(app).get('/api/health').expect(200);
    expect(res.body).toMatchObject({ success: true, status: 'ok' });
  });

  it('an unknown route returns 404 in the common format', async () => {
    const res = await request(app).get('/api/does-not-exist').expect(404);
    expect(res.body).toEqual({ success: false, message: 'Route GET /api/does-not-exist does not exist' });
  });

  it('invalid JSON returns 400', async () => {
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{ "a": ')
      .expect(400);
    expect(res.body).toEqual({ success: false, message: 'Invalid JSON in the request body' });
  });

  it('a body over the size limit returns 413', async () => {
    const res = await request(app)
      .post('/api/health')
      .send({ text: 'x'.repeat(200 * 1024) })
      .expect(413);
    expect(res.body.success).toBe(false);
  });

  it('CORS allows the frontend origin and helmet headers are present', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
