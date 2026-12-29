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
const dan = addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });

const loan = (id, userId, copyId, loanedAt, dueDate, returnedAt = null, penalty = 0) => ({
  id, userId, copyId, loanedAt, dueDate, returnedAt, extended: false, penalty,
});
const future = (days) => new Date(Date.now() + days * 86400000).toISOString();
const past = (days) => new Date(Date.now() - days * 86400000).toISOString();

writeData('loans', [
  loan(1, 2, 1, past(20), past(6)), // Ana: active and late
  loan(2, 2, 3, past(2), future(12)), // Ana: active, not late
  loan(3, 2, 5, past(60), past(46), past(40), 3), // Ana: returned late, 3 RON
  loan(4, 3, 7, past(5), future(9)), // Dan's loan: Ana must never see it
]);
const reservation = (id, userId, bookId, copyId, status, createdAt) => ({ id, userId, bookId, copyId, status, createdAt, expiresAt: null });
writeData('reservations', [
  reservation(1, 2, 4, 7, 'reserved', '2026-02-01T10:00:00.000Z'),
  reservation(2, 2, 5, null, 'cancelled', '2026-02-02T10:00:00.000Z'),
  reservation(3, 3, 6, null, 'pending', '2026-02-03T10:00:00.000Z'), // Dan's
]);

afterAll(() => cleanup());

describe.each(['/api/me/loans', '/api/me/reservations'])('access to %s', (url) => {
  it('returns 401 without a token and 403 for a librarian', async () => {
    await request(app).get(url).expect(401);
    await request(app).get(url).set(as(librarian)).expect(403);
  });
});

describe('GET /api/me/loans', () => {
  it('shows only my loans, newest first, with due dates and what I owe', async () => {
    const res = await request(app).get('/api/me/loans').set(as(ana)).expect(200);
    expect(res.body.loans.map((item) => item.id)).toEqual([2, 1, 3]);
    expect(res.body.loans.every((item) => item.userId === 2)).toBe(true);

    const [onTime, late, returned] = res.body.loans;
    expect(onTime).toMatchObject({ daysOverdue: 0, accruedPenalty: 0, bookTitle: expect.any(String), copyCode: expect.any(String) });
    expect(late.daysOverdue).toBeGreaterThanOrEqual(6);
    expect(late.accruedPenalty).toBe(late.daysOverdue * 0.5);
    expect(returned).toMatchObject({ penalty: 3 });
    expect(returned).not.toHaveProperty('accruedPenalty');
  });

  it('filters the active loans and the history', async () => {
    const active = await request(app).get('/api/me/loans?status=active').set(as(ana)).expect(200);
    expect(active.body.loans.map((item) => item.id)).toEqual([2, 1]);
    const history = await request(app).get('/api/me/loans?status=returned').set(as(ana)).expect(200);
    expect(history.body.loans.map((item) => item.id)).toEqual([3]);
    expect(history.body.filters).toEqual({ status: 'returned' });
  });

  it('cannot be pointed at another student with a query parameter', async () => {
    const res = await request(app).get('/api/me/loans?userId=3').set(as(ana)).expect(200);
    expect(res.body.loans.map((item) => item.id)).toEqual([2, 1, 3]);
  });

  it('shows Dan only his own loan', async () => {
    const res = await request(app).get('/api/me/loans').set(as(dan)).expect(200);
    expect(res.body.loans.map((item) => item.id)).toEqual([4]);
  });

  it('paginates and rejects invalid parameters', async () => {
    const res = await request(app).get('/api/me/loans?limit=2&page=2').set(as(ana)).expect(200);
    expect(res.body.loans.map((item) => item.id)).toEqual([3]);
    expect(res.body.pagination).toEqual({ page: 2, limit: 2, total: 3, pages: 2 });
    await request(app).get('/api/me/loans?status=lost').set(as(ana)).expect(400);
    await request(app).get('/api/me/loans?page=0').set(as(ana)).expect(400);
  });
});

describe('GET /api/me/reservations', () => {
  it('shows only my reservations, newest first, with the book and the held copy', async () => {
    const res = await request(app).get('/api/me/reservations').set(as(ana)).expect(200);
    expect(res.body.reservations.map((item) => item.id)).toEqual([2, 1]);
    expect(res.body.reservations[1]).toMatchObject({ status: 'reserved', copyCode: expect.any(String), bookTitle: expect.any(String) });
  });

  it('filters by status', async () => {
    const res = await request(app).get('/api/me/reservations?status=reserved').set(as(ana)).expect(200);
    expect(res.body.reservations.map((item) => item.id)).toEqual([1]);
  });

  it('shows Dan only his own reservation, and rejects an invalid status', async () => {
    const res = await request(app).get('/api/me/reservations').set(as(dan)).expect(200);
    expect(res.body.reservations.map((item) => item.id)).toEqual([3]);
    await request(app).get('/api/me/reservations?status=finished').set(as(dan)).expect(400);
  });
});
