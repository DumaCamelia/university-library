import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { writeData } = require('../data/store.js');
const { listLoans, listOverdueLoans } = require('../services/loanService.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
const asLibrarian = { Authorization: `Bearer ${signAccessToken(librarian).token}` };
const asStudent = { Authorization: `Bearer ${signAccessToken(ana).token}` };

const loan = (id, userId, copyId, loanedAt, dueDate, returnedAt = null, penalty = 0) => ({
  id, userId, copyId, loanedAt, dueDate, returnedAt, extended: false, penalty,
});
const NOW = new Date('2025-01-20T10:00:00.000Z');

// 1: Ana, late by 5 days (due 15 Jan)    2: Dan, late by 2 days (due 18 Jan)
// 3: Ana, on time (due 25 Jan)           4: Dan, returned late, penalty saved
// 5: Ana, returned on time
writeData('loans', [
  loan(1, 2, 1, '2025-01-01T10:00:00.000Z', '2025-01-15T10:00:00.000Z'),
  loan(2, 3, 2, '2025-01-04T10:00:00.000Z', '2025-01-18T10:00:00.000Z'),
  loan(3, 2, 3, '2025-01-11T10:00:00.000Z', '2025-01-25T10:00:00.000Z'),
  loan(4, 3, 4, '2024-12-01T10:00:00.000Z', '2024-12-15T10:00:00.000Z', '2024-12-18T10:00:00.000Z', 1.5),
  loan(5, 2, 5, '2024-11-01T10:00:00.000Z', '2024-11-15T10:00:00.000Z', '2024-11-10T10:00:00.000Z'),
]);

afterAll(() => cleanup());

describe('access', () => {
  it.each(['/api/librarian/loans', '/api/librarian/loans/overdue'])('%s: 401 without a token, 403 for a student', async (url) => {
    await request(app).get(url).expect(401);
    await request(app).get(url).set(asStudent).expect(403);
  });
});

describe('listLoans', () => {
  it('lists every loan, newest first, with student, book and copy details', () => {
    const { loans, pagination } = listLoans({ page: 1, limit: 10 }, NOW);
    expect(loans.map((item) => item.id)).toEqual([3, 2, 1, 4, 5]);
    expect(pagination).toEqual({ page: 1, limit: 10, total: 5, pages: 1 });
    expect(loans.find((item) => item.id === 1)).toMatchObject({
      studentName: 'Ana',
      studentEmail: 'ana@example.com',
      bookId: 1,
      bookTitle: 'MongoDB: The Definitive Guide',
      copyCode: 'LIB-0001-01',
    });
  });

  it('shows the lateness and the accumulated penalty only for books that are still out', () => {
    const { loans } = listLoans({ page: 1, limit: 10 }, NOW);
    const byId = (id) => loans.find((item) => item.id === id);
    expect(byId(1)).toMatchObject({ daysOverdue: 5, accruedPenalty: 2.5, penalty: 0 });
    expect(byId(2)).toMatchObject({ daysOverdue: 2, accruedPenalty: 1 });
    expect(byId(3)).toMatchObject({ daysOverdue: 0, accruedPenalty: 0 });
    // A returned loan keeps its saved penalty and has no accumulating fields
    expect(byId(4)).toMatchObject({ penalty: 1.5 });
    expect(byId(4)).not.toHaveProperty('accruedPenalty');
  });

  it('filters by status and by student', () => {
    expect(listLoans({ status: 'active', page: 1, limit: 10 }, NOW).loans.map((item) => item.id)).toEqual([3, 2, 1]);
    expect(listLoans({ status: 'returned', page: 1, limit: 10 }, NOW).loans.map((item) => item.id)).toEqual([4, 5]);
    expect(listLoans({ userId: 3, page: 1, limit: 10 }, NOW).loans.map((item) => item.id)).toEqual([2, 4]);
  });
});

describe('listOverdueLoans', () => {
  it('lists only the late loans that are not returned, the oldest due date first', () => {
    const { loans, pagination } = listOverdueLoans({ page: 1, limit: 10 }, NOW);
    expect(loans.map((item) => item.id)).toEqual([1, 2]);
    expect(pagination.total).toBe(2);
  });

  it('adds up the penalties of ALL the overdue loans, not just the page', () => {
    const firstPage = listOverdueLoans({ page: 1, limit: 1 }, NOW);
    expect(firstPage.loans).toHaveLength(1);
    expect(firstPage.totalAccruedPenalty).toBe(3.5); // 2.5 + 1
  });

  it('is empty when nothing is late', () => {
    const result = listOverdueLoans({ page: 1, limit: 10 }, new Date('2025-01-10T10:00:00.000Z'));
    expect(result).toMatchObject({ loans: [], totalAccruedPenalty: 0, pagination: { total: 0, pages: 0 } });
  });
});

describe('GET /api/librarian/loans', () => {
  it('lists the loans with pagination and the echoed filters', async () => {
    const res = await request(app).get('/api/librarian/loans?limit=2').set(asLibrarian).expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.loans).toHaveLength(2);
    expect(res.body.pagination).toMatchObject({ page: 1, limit: 2, total: 5, pages: 3 });
    expect(res.body.filters).toEqual({ status: null, userId: null });
  });

  it('filters by status and userId', async () => {
    const returned = await request(app).get('/api/librarian/loans?status=returned').set(asLibrarian).expect(200);
    expect(returned.body.loans.map((item) => item.id)).toEqual([4, 5]);
    const dan = await request(app).get('/api/librarian/loans?userId=3&status=active').set(asLibrarian).expect(200);
    expect(dan.body.loans.map((item) => item.id)).toEqual([2]);
    expect(dan.body.filters).toEqual({ status: 'active', userId: 3 });
  });

  it.each(['status=lost', 'userId=abc', 'userId=0', 'page=0', 'limit=x'])('returns 400 for ?%s', async (query) => {
    await request(app).get(`/api/librarian/loans?${query}`).set(asLibrarian).expect(400);
  });
});

describe('GET /api/librarian/loans/overdue', () => {
  it('lists the overdue loans with the total penalty (these test dates are long past)', async () => {
    const res = await request(app).get('/api/librarian/loans/overdue').set(asLibrarian).expect(200);
    expect(res.body.loans.map((item) => item.id)).toEqual([1, 2, 3]); // all three active loans are late "now"
    res.body.loans.forEach((item) => {
      expect(item.daysOverdue).toBeGreaterThan(0);
      expect(item.accruedPenalty).toBe(item.daysOverdue * 0.5);
    });
    const sum = res.body.loans.reduce((total, item) => total + item.accruedPenalty, 0);
    expect(res.body.totalAccruedPenalty).toBeCloseTo(sum, 2);
  });

  it('paginates and rejects an invalid page', async () => {
    const res = await request(app).get('/api/librarian/loans/overdue?page=2&limit=2').set(asLibrarian).expect(200);
    expect(res.body.loans.map((item) => item.id)).toEqual([3]);
    await request(app).get('/api/librarian/loans/overdue?page=0').set(asLibrarian).expect(400);
  });
});
