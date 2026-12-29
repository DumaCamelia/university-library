import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { writeData, readData } = require('../data/store.js');
const stats = require('../services/statsService.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });

const NOW = new Date('2026-06-15T12:00:00.000Z');
const copyOfBook = (bookId) => readData('copies').find((item) => item.bookId === bookId).id;
const loan = (id, bookId, loanedAt, dueDate, returnedAt = null) => ({ id, userId: 2, copyId: copyOfBook(bookId), loanedAt, dueDate, returnedAt, extended: false, penalty: 0 });

afterAll(() => cleanup());

describe('statistics without loans', () => {
  it('returns empty lists, zero months and a delay rate of 0', () => {
    writeData('loans', []);
    const result = stats.getStatistics({ top: 3, months: 3 }, NOW);
    expect(result.mostBorrowedBooks).toEqual([]);
    expect(result.loansPerMonth).toEqual([
      { month: '2026-04', loans: 0 },
      { month: '2026-05', loans: 0 },
      { month: '2026-06', loans: 0 },
    ]);
    expect(result.delay).toEqual({ totalLoans: 0, lateLoans: 0, rate: 0 });
  });
});

describe('statistics with loans', () => {
  beforeAll(() => writeData('loans', [
    loan(1, 1, '2026-06-01T10:00:00.000Z', '2026-06-15T10:00:00.000Z', '2026-06-10T10:00:00.000Z'), // on time
    loan(2, 1, '2026-05-02T10:00:00.000Z', '2026-05-16T10:00:00.000Z', '2026-05-20T10:00:00.000Z'), // returned late
    loan(3, 2, '2026-05-10T10:00:00.000Z', '2026-05-24T10:00:00.000Z'), // not returned, past due
    loan(4, 1, '2025-06-20T10:00:00.000Z', '2025-07-04T10:00:00.000Z', '2025-07-01T10:00:00.000Z'), // a year ago
    loan(5, 2, '2026-06-10T10:00:00.000Z', '2026-06-24T10:00:00.000Z'), // on loan, not due yet
  ]));

  it('lists the most borrowed books first, with the number of loans', () => {
    const top = stats.mostBorrowedBooks(5);
    expect(top.map((item) => [item.bookId, item.loans])).toEqual([[1, 3], [2, 2]]);
    expect(top[0].title).toEqual(expect.any(String));
  });

  it('cuts the list at the requested size', () => {
    expect(stats.mostBorrowedBooks(1)).toHaveLength(1);
  });

  it('counts the loans of each month, oldest first, and leaves out older loans', () => {
    const result = stats.loansPerMonth(3, NOW);
    expect(result).toEqual([
      { month: '2026-04', loans: 0 },
      { month: '2026-05', loans: 2 },
      { month: '2026-06', loans: 2 },
    ]);
    const year = stats.loansPerMonth(12, NOW);
    expect(year).toHaveLength(12);
    expect(year[0]).toEqual({ month: '2025-07', loans: 0 });
  });

  it('crosses the year boundary correctly', () => {
    const months = stats.loansPerMonth(3, new Date('2026-01-10T00:00:00.000Z')).map((item) => item.month);
    expect(months).toEqual(['2025-11', '2025-12', '2026-01']);
  });

  it('counts late loans: returned late, or still out and past due', () => {
    expect(stats.delayRate(NOW)).toEqual({ totalLoans: 5, lateLoans: 2, rate: 0.4 });
  });

  it('a loan returned exactly at the due moment is not late', () => {
    writeData('loans', [loan(1, 1, '2026-06-01T10:00:00.000Z', '2026-06-15T10:00:00.000Z', '2026-06-15T10:00:00.000Z')]);
    expect(stats.delayRate(NOW).lateLoans).toBe(0);
  });
});

describe('GET /api/librarian/stats', () => {
  it('answers 200 with the three statistics', async () => {
    const res = await request(app).get('/api/librarian/stats?top=2&months=2').set(as(librarian)).expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.mostBorrowedBooks.length).toBeLessThanOrEqual(2);
    expect(res.body.loansPerMonth).toHaveLength(2);
    expect(res.body.delay).toEqual({ totalLoans: 1, lateLoans: 0, rate: 0 });
  });

  it('uses 5 books and 12 months by default', async () => {
    const res = await request(app).get('/api/librarian/stats').set(as(librarian)).expect(200);
    expect(res.body.loansPerMonth).toHaveLength(12);
  });

  it.each(['top=0', 'top=21', 'top=abc', 'months=37', 'months=-1', 'months=1.5'])('returns 400 for ?%s', async (query) => {
    await request(app).get(`/api/librarian/stats?${query}`).set(as(librarian)).expect(400);
  });

  it('is for librarians only', async () => {
    await request(app).get('/api/librarian/stats').expect(401);
    await request(app).get('/api/librarian/stats').set(as(ana)).expect(403);
  });
});
