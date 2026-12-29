import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { writeData } = require('../data/store.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
const asLibrarian = { Authorization: `Bearer ${signAccessToken(librarian).token}` };
const asStudent = { Authorization: `Bearer ${signAccessToken(ana).token}` };

const item = (id, userId, bookId, copyId, status, createdAt) => ({ id, userId, bookId, copyId, status, createdAt, expiresAt: null });
writeData('reservations', [
  item(1, 2, 1, 1, 'reserved', '2026-02-01T10:00:00.000Z'),
  item(2, 2, 2, null, 'pending', '2026-02-02T10:00:00.000Z'),
  item(3, 2, 2, null, 'cancelled', '2026-02-03T10:00:00.000Z'),
  item(4, 2, 3, null, 'pending', '2026-02-04T10:00:00.000Z'),
]);

afterAll(() => cleanup());

describe('GET /api/librarian/reservations', () => {
  it('returns 401 without a token and 403 for a student', async () => {
    await request(app).get('/api/librarian/reservations').expect(401);
    await request(app).get('/api/librarian/reservations').set(asStudent).expect(403);
  });

  it('lists the reservations newest first, with book, copy and student details', async () => {
    const res = await request(app).get('/api/librarian/reservations').set(asLibrarian).expect(200);
    expect(res.body.reservations.map((r) => r.id)).toEqual([4, 3, 2, 1]);
    expect(res.body.reservations[3]).toMatchObject({
      studentName: 'Ana',
      bookTitle: 'MongoDB: The Definitive Guide',
      copyCode: 'LIB-0001-01',
    });
    expect(res.body.pagination).toEqual({ page: 1, limit: 10, total: 4, pages: 1 });
    expect(res.body.filters).toEqual({ status: null, bookId: null });
  });

  it('filters by status and by book', async () => {
    const pending = await request(app).get('/api/librarian/reservations?status=pending').set(asLibrarian).expect(200);
    expect(pending.body.reservations.map((r) => r.id)).toEqual([4, 2]);
    const book2 = await request(app).get('/api/librarian/reservations?bookId=2').set(asLibrarian).expect(200);
    expect(book2.body.reservations.map((r) => r.id)).toEqual([3, 2]);
  });

  it('paginates', async () => {
    const res = await request(app).get('/api/librarian/reservations?page=2&limit=3').set(asLibrarian).expect(200);
    expect(res.body.reservations.map((r) => r.id)).toEqual([1]);
  });

  it.each(['status=finished', 'bookId=abc', 'page=0'])('returns 400 for ?%s', async (query) => {
    await request(app).get(`/api/librarian/reservations?${query}`).set(asLibrarian).expect(400);
  });
});
