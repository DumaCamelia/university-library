import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { readData, writeData } = require('../data/store.js');
const { registerLoan, returnLoan, extendLoan } = require('../services/loanService.js');
const { computeDueDate, computePenalty } = require('../services/loanRules.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
addUser(dataDir, { id: 4, name: 'Eva', email: 'eva@example.com', role: 'student' });
const asLibrarian = { Authorization: `Bearer ${signAccessToken(librarian).token}` };
const asStudent = { Authorization: `Bearer ${signAccessToken(ana).token}` };

const borrow = (userId, copyId) => request(app).post('/api/librarian/loans').set(asLibrarian).send({ userId, copyId });
const oldLoan = (id, userId, copyId, overrides = {}) => ({
  id,
  userId,
  copyId,
  loanedAt: '2025-01-01T10:00:00.000Z',
  dueDate: '2025-01-15T10:00:00.000Z',
  returnedAt: null,
  extended: false,
  penalty: 0,
  ...overrides,
});

afterAll(() => cleanup());

describe('POST /api/librarian/loans - access', () => {
  it('returns 401 without a token and 403 for a student', async () => {
    await request(app).post('/api/librarian/loans').send({ userId: 2, copyId: 1 }).expect(401);
    await request(app).post('/api/librarian/loans').set(asStudent).send({ userId: 2, copyId: 1 }).expect(403);
  });
});

describe('POST /api/librarian/loans - registering', () => {
  it('registers a loan for 14 days and marks the copy as borrowed', async () => {
    const res = await borrow(2, 1).expect(201);
    const { loan } = res.body;

    expect(loan).toMatchObject({
      id: 1,
      userId: 2,
      copyId: 1,
      returnedAt: null,
      extended: false,
      penalty: 0,
      bookId: 1,
      bookTitle: 'MongoDB: The Definitive Guide',
      copyCode: 'LIB-0001-01',
    });
    expect(loan.dueDate).toBe(computeDueDate(loan.loanedAt));

    const copies = await request(app).get('/api/librarian/copies?status=borrowed').set(asLibrarian).expect(200);
    expect(copies.body.copies.map((copy) => copy.id)).toEqual([1]);
    const book = (await request(app).get('/api/books/1')).body.book;
    expect(book).toMatchObject({ totalCopies: 2, availableCopies: 1 });
  });

  it('returns 409 when the copy is already borrowed, even by another student', async () => {
    const res = await borrow(3, 1).expect(409);
    expect(res.body.message).toBe('Copy 1 is not available (status: borrowed)');
  });

  it.each(['lost', 'reserved'])('returns 409 when the copy is %s', async (status) => {
    const copies = readData('copies');
    copies.find((copy) => copy.id === 10).status = status;
    writeData('copies', copies);
    await borrow(3, 10).expect(409);
  });

  it('does not change anything when the loan is refused', async () => {
    const before = readData('loans').length;
    await borrow(3, 1).expect(409);
    expect(readData('loans')).toHaveLength(before);
  });

  it('returns 404 for an unknown student, a librarian id or an unknown copy', async () => {
    expect((await borrow(999, 20).expect(404)).body.message).toBe('Student 999 does not exist');
    await borrow(1, 20).expect(404); // user 1 is a librarian, not a student
    expect((await borrow(3, 9999).expect(404)).body.message).toBe('Copy 9999 does not exist');
  });

  it.each([
    ['a missing body', undefined],
    ['a missing copyId', { userId: 3 }],
    ['a missing userId', { copyId: 20 }],
    ['ids sent as text', { userId: '3', copyId: '20' }],
    ['a zero id', { userId: 3, copyId: 0 }],
    ['a decimal id', { userId: 3, copyId: 1.5 }],
    ['a negative id', { userId: -3, copyId: 20 }],
  ])('returns 400 for %s', async (_label, body) => {
    const res = await request(app).post('/api/librarian/loans').set(asLibrarian).send(body).expect(400);
    expect(res.body.success).toBe(false);
  });
});

describe('the limit of 5 active loans', () => {
  it('refuses the 6th active loan, but other students can still borrow', async () => {
    for (const copyId of [3, 5, 7, 9, 11]) await borrow(4, copyId).expect(201);
    const res = await borrow(4, 13).expect(409);
    expect(res.body.message).toMatch(/already has 5 active loans \(maximum 5\)/);

    await borrow(3, 13).expect(201);
  });

  it('counts a late, not returned loan as active and ignores returned loans', () => {
    // Student 3 (Dan) has 1 loan from the previous test. Add 3 old loans: 1 late and not returned,
    // 1 returned, 1 more late. Active = 1 + 2 = 3.
    const loans = readData('loans');
    writeData('loans', [
      ...loans,
      oldLoan(100, 3, 14),
      oldLoan(101, 3, 15, { returnedAt: '2025-01-10T10:00:00.000Z' }),
      oldLoan(102, 3, 16),
    ]);

    // Two more are allowed (3 active -> 5), the third is refused
    const copyIds = [17, 19, 21];
    registerLoan({ userId: 3, copyId: copyIds[0] });
    registerLoan({ userId: 3, copyId: copyIds[1] });
    expect(() => registerLoan({ userId: 3, copyId: copyIds[2] })).toThrow(/already has 5 active loans/);
  });
});

describe('registerLoan', () => {
  it('uses the given moment as the start of the loan', () => {
    const now = new Date('2026-03-01T09:00:00.000Z');
    const loan = registerLoan({ userId: 2, copyId: 23 }, now);
    expect(loan.loanedAt).toBe('2026-03-01T09:00:00.000Z');
    expect(loan.dueDate).toBe('2026-03-15T09:00:00.000Z');
  });
});

describe('PATCH /api/librarian/loans/:id/return', () => {
  const giveBack = (id) => request(app).patch(`/api/librarian/loans/${id}/return`).set(asLibrarian);

  it('returns 401 without a token and 403 for a student', async () => {
    await request(app).patch('/api/librarian/loans/1/return').expect(401);
    await request(app).patch('/api/librarian/loans/1/return').set(asStudent).expect(403);
  });

  it('closes a loan returned on time: no penalty, the copy is available again', async () => {
    const res = await giveBack(1).expect(200);
    expect(res.body.loan).toMatchObject({ id: 1, copyId: 1, penalty: 0, extended: false });
    expect(new Date(res.body.loan.returnedAt).getTime()).toBeGreaterThan(new Date(res.body.loan.loanedAt).getTime());

    const copy = (await request(app).get('/api/librarian/copies?bookId=1').set(asLibrarian)).body.copies.find((c) => c.id === 1);
    expect(copy.status).toBe('available');
    expect((await request(app).get('/api/books/1')).body.book.availableCopies).toBe(2);
  });

  it('returns 409 when the loan was already returned, and keeps the first return', async () => {
    const first = readData('loans').find((loan) => loan.id === 1);
    const res = await giveBack(1).expect(409);
    expect(res.body.message).toBe('Loan 1 was already returned');
    expect(readData('loans').find((loan) => loan.id === 1)).toEqual(first);
  });

  it('saves the penalty of a late return: 0.50 RON for each day of delay', async () => {
    const loans = readData('loans');
    writeData('loans', [...loans, oldLoan(200, 2, 25)]); // due on 2025-01-15, returned now
    const copies = readData('copies');
    copies.find((copy) => copy.id === 25).status = 'borrowed';
    writeData('copies', copies);

    const res = await giveBack(200).expect(200);
    const { dueDate, returnedAt, penalty } = res.body.loan;
    expect(penalty).toBeGreaterThan(0);
    expect(penalty).toBe(computePenalty(dueDate, returnedAt));
    expect(readData('loans').find((loan) => loan.id === 200).penalty).toBe(penalty); // saved, not only shown
    expect(readData('copies').find((copy) => copy.id === 25).status).toBe('available');
  });

  it('returns 404 when the loan does not exist', async () => {
    const res = await giveBack(9999).expect(404);
    expect(res.body).toEqual({ success: false, message: 'Loan 9999 does not exist' });
  });

  it.each(['abc', '0', '-1', '1.5'])('returns 400 for the id "%s"', async (id) => {
    await giveBack(id).expect(400);
  });
});

describe('returnLoan', () => {
  it('calculates the penalty from the given moment', () => {
    writeData('loans', [...readData('loans'), oldLoan(300, 2, 26)]); // due 2025-01-15T10:00
    const copies = readData('copies');
    copies.find((copy) => copy.id === 26).status = 'borrowed';
    writeData('copies', copies);

    const loan = returnLoan(300, new Date('2025-01-20T10:00:00.000Z')); // exactly 5 days late
    expect(loan).toMatchObject({ returnedAt: '2025-01-20T10:00:00.000Z', penalty: 2.5 });
  });

  it('is free of penalty on the due moment itself', () => {
    writeData('loans', [...readData('loans'), oldLoan(301, 2, 22)]);
    expect(returnLoan(301, new Date('2025-01-15T10:00:00.000Z')).penalty).toBe(0);
  });
});

describe('PATCH /api/librarian/loans/:id/extend', () => {
  const extend = (id) => request(app).patch(`/api/librarian/loans/${id}/extend`).set(asLibrarian);

  it('returns 401 without a token and 403 for a student', async () => {
    await request(app).patch('/api/librarian/loans/1/extend').expect(401);
    await request(app).patch('/api/librarian/loans/1/extend').set(asStudent).expect(403);
  });

  it('adds 7 days to the due date and marks the loan as extended', async () => {
    const loan = (await borrow(2, 2).expect(201)).body.loan;
    const res = await extend(loan.id).expect(200);

    const expected = new Date(new Date(loan.dueDate).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    expect(res.body.loan).toMatchObject({ id: loan.id, extended: true, dueDate: expected, returnedAt: null });
    expect(readData('loans').find((candidate) => candidate.id === loan.id).dueDate).toBe(expected); // saved
  });

  it('returns 409 for a second extension and keeps the due date', async () => {
    const loan = readData('loans').find((candidate) => candidate.extended && candidate.userId === 2 && candidate.copyId === 2);
    const res = await extend(loan.id).expect(409);
    expect(res.body.message).toBe(`Loan ${loan.id} was already extended once`);
    expect(readData('loans').find((candidate) => candidate.id === loan.id).dueDate).toBe(loan.dueDate);
  });

  it('returns 409 for a loan that was already returned', async () => {
    await extend(1).expect(409); // loan 1 was returned in the tests above
  });

  it('also extends a late loan', async () => {
    writeData('loans', [...readData('loans'), oldLoan(400, 2, 24)]); // due on 2025-01-15
    const res = await extend(400).expect(200);
    expect(res.body.loan.dueDate).toBe('2025-01-22T10:00:00.000Z');
  });

  it('returns 404 when the loan does not exist', async () => {
    await extend(9999).expect(404);
  });

  it.each(['abc', '0', '-1'])('returns 400 for the id "%s"', async (id) => {
    await extend(id).expect(400);
  });
});

describe('a penalty after an extension', () => {
  it('is calculated from the extended due date', () => {
    writeData('loans', [...readData('loans'), oldLoan(401, 2, 18)]); // due 2025-01-15T10:00
    extendLoan(401); // new due date 2025-01-22T10:00
    expect(returnLoan(401, new Date('2025-01-22T10:00:00.000Z')).penalty).toBe(0);

    writeData('loans', [...readData('loans'), oldLoan(402, 2, 12)]);
    extendLoan(402);
    expect(returnLoan(402, new Date('2025-01-24T10:00:00.000Z')).penalty).toBe(1); // 2 days after the new date
  });
});
