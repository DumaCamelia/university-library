import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { readData, writeData } = require('../data/store.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
const dan = addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });
const get = (user, query = '') => request(app).get(`/api/me/recommendations${query}`).set(as(user));

const copyOf = (bookId) => readData('copies').find((item) => item.bookId === bookId).id;
const loan = (id, userId, bookId, returnedAt = null) => ({ id, userId, copyId: copyOf(bookId), loanedAt: '2026-01-05T10:00:00.000Z', dueDate: '2026-01-19T10:00:00.000Z', returnedAt, extended: false, penalty: 0 });

afterAll(() => cleanup());

describe('GET /api/me/recommendations', () => {
  beforeAll(() => {
    // Seed domains: 3 = React, 4 = Node.js, 5 and 8 = React, 7 = Node.js, 1 and 6 = MongoDB
    writeData('books', [
      ...readData('books'),
      { id: 100, title: 'Full stack: React and Node', authors: ['A. Author'], isbn: '9780132350884', domains: ['React', 'Node.js'] },
    ]);
    writeData('loans', [
      loan(1, 2, 3, '2026-01-10T10:00:00.000Z'), // React, returned
      loan(2, 2, 4), // Node.js, still out
      loan(3, 2, 3), // React again
    ]);
  });

  it('asks for a token and a student account', async () => {
    await request(app).get('/api/me/recommendations').expect(401);
    await get(librarian).expect(403);
  });

  it('explains what it is based on: the domains of the borrowed books, most borrowed first', async () => {
    const res = await get(ana).expect(200);
    expect(res.body.basedOn).toEqual([
      { domain: 'React', loans: 2 },
      { domain: 'Node.js', loans: 1 },
    ]);
  });

  it('recommends books of the same domains, best score first, never books already borrowed', async () => {
    const res = await get(ana, '?limit=20').expect(200);
    const ids = res.body.recommendations.map((item) => item.id);
    expect(ids[0]).toBe(100); // React (2) + Node.js (1) = 3
    expect(res.body.recommendations[0]).toMatchObject({ score: 3, matchedDomains: ['React', 'Node.js'] });
    expect(ids).not.toContain(3);
    expect(ids).not.toContain(4);
    expect(ids).not.toContain(1); // MongoDB: not a domain of Ana
    expect(res.body.recommendations.every((item) => item.score > 0)).toBe(true);
    expect(res.body.recommendations[0]).toHaveProperty('availableCopies');
  });

  it('on equal scores shows the books with a free copy first, then by title', async () => {
    const copies = readData('copies');
    copies.filter((item) => item.bookId === 5).forEach((item) => (item.status = 'borrowed'));
    writeData('copies', copies);
    const res = await get(ana, '?limit=20').expect(200);
    const reactOnly = res.body.recommendations.filter((item) => item.score === 2).map((item) => item.id);
    expect(reactOnly.indexOf(8)).toBeLessThan(reactOnly.indexOf(5)); // 5 has no free copy
  });

  it('skips a book the student has reserved', async () => {
    writeData('reservations', [{ id: 1, userId: 2, bookId: 100, copyId: null, status: 'pending', createdAt: '2026-02-01T10:00:00.000Z', expiresAt: null }]);
    const res = await get(ana, '?limit=20').expect(200);
    expect(res.body.recommendations.map((item) => item.id)).not.toContain(100);

    writeData('reservations', [{ id: 1, userId: 2, bookId: 100, copyId: null, status: 'cancelled', createdAt: '2026-02-01T10:00:00.000Z', expiresAt: null }]);
    const again = await get(ana, '?limit=20').expect(200);
    expect(again.body.recommendations.map((item) => item.id)).toContain(100);
  });

  it('respects the limit', async () => {
    const res = await get(ana, '?limit=1').expect(200);
    expect(res.body.recommendations).toHaveLength(1);
  });

  it('returns empty lists for a student without loans, and never uses another student loans', async () => {
    const res = await get(dan).expect(200);
    expect(res.body).toEqual({ success: true, basedOn: [], recommendations: [] });
  });

  it.each(['limit=0', 'limit=21', 'limit=abc'])('returns 400 for ?%s', async (query) => {
    await get(ana, `?${query}`).expect(400);
  });
});
