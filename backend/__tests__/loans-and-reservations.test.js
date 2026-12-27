import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { readData, writeData } = require('../data/store.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
const dan = addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
const eva = addUser(dataDir, { id: 4, name: 'Eva', email: 'eva@example.com', role: 'student' });
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });

const reserve = (user, bookId) => request(app).post('/api/reservations').set(as(user)).send({ bookId });
const lend = (body) => request(app).post('/api/librarian/loans').set(as(librarian)).send(body);
const extend = (id) => request(app).patch(`/api/librarian/loans/${id}/extend`).set(as(librarian));
const copy = (id) => readData('copies').find((item) => item.id === id);
const reservation = (id) => readData('reservations').find((item) => item.id === id);

afterAll(() => cleanup());

describe('a loan from a reservation', () => {
  it('turns the reservation into a loan: copy borrowed, reservation fulfilled', async () => {
    const reserved = (await reserve(ana, 1).expect(201)).body.reservation; // holds copy 1
    expect(copy(1).status).toBe('reserved');

    const res = await lend({ reservationId: reserved.id }).expect(201);
    expect(res.body.loan).toMatchObject({ userId: 2, copyId: 1, bookTitle: 'MongoDB: The Definitive Guide', returnedAt: null });
    expect(copy(1).status).toBe('borrowed');
    expect(reservation(reserved.id).status).toBe('fulfilled');
  });

  it('refuses the same reservation a second time', async () => {
    const res = await lend({ reservationId: 1 }).expect(409);
    expect(res.body.message).toBe('Reservation 1 cannot become a loan (status: fulfilled)');
  });

  it('refuses a pending reservation (no copy held) and a cancelled one', async () => {
    const copies = readData('copies');
    copies.filter((item) => item.bookId === 2).forEach((item) => (item.status = 'borrowed'));
    writeData('copies', copies);
    const pending = (await reserve(dan, 2).expect(201)).body.reservation;
    expect(pending.status).toBe('pending');
    expect((await lend({ reservationId: pending.id }).expect(409)).body.message).toMatch(/status: pending/);

    await request(app).delete(`/api/reservations/${pending.id}`).set(as(dan)).expect(204);
    await lend({ reservationId: pending.id }).expect(409);
  });

  it('refuses when the student already has 5 active loans and keeps the reservation', async () => {
    const reserved = (await reserve(dan, 3).expect(201)).body.reservation;
    const loans = readData('loans');
    for (let i = 1; i <= 5; i += 1) {
      loans.push({ id: 100 + i, userId: 3, copyId: 20 + i, loanedAt: '2026-01-01T10:00:00.000Z', dueDate: '2026-01-15T10:00:00.000Z', returnedAt: null, extended: false, penalty: 0 });
    }
    writeData('loans', loans);

    await lend({ reservationId: reserved.id }).expect(409);
    expect(reservation(reserved.id).status).toBe('reserved');
    expect(copy(reserved.copyId).status).toBe('reserved');
  });

  it('returns 404 for an unknown reservation', async () => {
    await lend({ reservationId: 9999 }).expect(404);
  });

  it.each([
    ['reservationId as text', { reservationId: '1' }],
    ['a zero reservationId', { reservationId: 0 }],
    ['reservationId together with userId and copyId', { reservationId: 1, userId: 2, copyId: 3 }],
  ])('returns 400 for %s', async (_label, body) => {
    await lend(body).expect(400);
  });

  it('refuses a direct loan of a reserved copy, even to the student who reserved it', async () => {
    const reserved = (await reserve(ana, 4).expect(201)).body.reservation;
    const res = await lend({ userId: 2, copyId: reserved.copyId }).expect(409);
    expect(res.body.message).toMatch(/status: reserved/);
  });
});

describe('extension blocked by a reservation', () => {
  // Starts a loan of a free copy of the given book
  const startLoan = async (userId, bookId) => {
    const free = readData('copies').find((item) => item.bookId === bookId && item.status === 'available');
    return (await lend({ userId, copyId: free.id }).expect(201)).body.loan;
  };

  it('is refused while another student has an active reservation for the book', async () => {
    const loan = await startLoan(2, 7);
    await reserve(dan, 7).expect(201); // Dan reserves the other copy of the same book

    const res = await extend(loan.id).expect(409);
    expect(res.body.message).toBe(`Loan ${loan.id} cannot be extended: another student reserved this book`);
    expect(readData('loans').find((item) => item.id === loan.id).extended).toBe(false);
  });

  it('is allowed again after the other reservation is cancelled', async () => {
    const waiting = readData('reservations').find((item) => item.userId === 3 && item.bookId === 7 && item.status === 'reserved');
    await request(app).delete(`/api/reservations/${waiting.id}`).set(as(dan)).expect(204);
    const loan = readData('loans').find((item) => item.userId === 2 && item.bookId === undefined && copy(item.copyId).bookId === 7);
    await extend(loan.id).expect(200);
  });

  it('is not blocked by a reservation of another book', async () => {
    const loan = await startLoan(2, 8);
    await reserve(dan, 9).expect(201);
    await extend(loan.id).expect(200);
  });

  it("is not blocked by the loan owner's own reservation", async () => {
    await reserve(ana, 10).expect(201); // Ana reserves a copy of book 10...
    const loan = await startLoan(2, 10); // ...and the librarian lends her the other copy
    await extend(loan.id).expect(200);
  });

  it('is not blocked by a fulfilled reservation', async () => {
    const loan = await startLoan(2, 11);
    const held = (await reserve(eva, 11).expect(201)).body.reservation;
    await extend(loan.id).expect(409); // blocked while Eva's reservation is active
    await lend({ reservationId: held.id }).expect(201); // Eva picks up the copy: reservation fulfilled
    expect(reservation(held.id).status).toBe('fulfilled');
    await extend(loan.id).expect(200);
  });
});
