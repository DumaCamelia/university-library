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
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });
const reserve = (user, body) => request(app).post('/api/reservations').set(as(user)).send(body);

afterAll(() => cleanup());

describe('POST /api/reservations - access', () => {
  it('returns 401 without a token and 403 for a librarian', async () => {
    await request(app).post('/api/reservations').send({ bookId: 1 }).expect(401);
    await reserve(librarian, { bookId: 1 }).expect(403);
  });
});

describe('POST /api/reservations', () => {
  it('holds a free copy for the student: status "reserved"', async () => {
    const res = await reserve(ana, { bookId: 1 }).expect(201);
    expect(res.body.reservation).toMatchObject({
      id: 1,
      userId: 2,
      bookId: 1,
      copyId: 1,
      status: 'reserved',
      expiresAt: expect.any(String),
      bookTitle: 'MongoDB: The Definitive Guide',
      copyCode: 'LIB-0001-01',
    });
    expect(readData('copies').find((copy) => copy.id === 1).status).toBe('reserved');
    expect((await request(app).get('/api/books/1')).body.book.availableCopies).toBe(1);
  });

  it('uses the userId of the token, not one sent in the body', async () => {
    const res = await reserve(dan, { bookId: 1, userId: 2 }).expect(201);
    expect(res.body.reservation).toMatchObject({ userId: 3, copyId: 2, status: 'reserved' });
  });

  it('waits when no copy is free: status "pending", nothing is held', async () => {
    const res = await reserve(ana, { bookId: 1 }).expect(409); // Ana already has an active reservation here
    expect(res.body.message).toMatch(/already have an active reservation/);

    const copies = readData('copies');
    copies.filter((copy) => copy.bookId === 2).forEach((copy) => (copy.status = 'borrowed'));
    writeData('copies', copies);

    const pending = await reserve(ana, { bookId: 2 }).expect(201);
    expect(pending.body.reservation).toMatchObject({ bookId: 2, copyId: null, status: 'pending', copyCode: null });
  });

  it('returns 409 for a second active reservation of the same book, also when pending', async () => {
    await reserve(ana, { bookId: 2 }).expect(409);
  });

  it('returns 409 when the student already has a copy of the book on loan', async () => {
    writeData('loans', [
      {
        id: 1, userId: 3, copyId: 5, loanedAt: '2026-01-01T10:00:00.000Z', dueDate: '2026-01-15T10:00:00.000Z',
        returnedAt: null, extended: false, penalty: 0,
      },
    ]); // copy 5 belongs to book 3
    const res = await reserve(dan, { bookId: 3 }).expect(409);
    expect(res.body.message).toMatch(/on loan/);
  });

  it('allows a reservation again after a returned loan', async () => {
    const loans = readData('loans');
    loans[0].returnedAt = '2026-01-10T10:00:00.000Z';
    writeData('loans', loans);
    await reserve(dan, { bookId: 3 }).expect(201);
  });

  it('returns 404 when the book does not exist', async () => {
    const res = await reserve(dan, { bookId: 9999 }).expect(404);
    expect(res.body).toEqual({ success: false, message: 'Book 9999 does not exist' });
  });

  it.each([
    ['a missing body', undefined],
    ['a missing bookId', {}],
    ['a bookId sent as text', { bookId: '1' }],
    ['a zero bookId', { bookId: 0 }],
    ['a decimal bookId', { bookId: 1.5 }],
  ])('returns 400 for %s', async (_label, body) => {
    await request(app).post('/api/reservations').set(as(dan)).send(body).expect(400);
  });
});

describe('DELETE /api/reservations/:id', () => {
  const cancel = (user, id) => request(app).delete(`/api/reservations/${id}`).set(as(user));

  it('returns 401 without a token and 403 for a librarian', async () => {
    await request(app).delete('/api/reservations/1').expect(401);
    await cancel(librarian, 1).expect(403);
  });

  it('cancels a reservation and puts the held copy back on the shelf', async () => {
    const created = (await reserve(ana, { bookId: 4 }).expect(201)).body.reservation;
    expect(readData('copies').find((copy) => copy.id === created.copyId).status).toBe('reserved');

    const res = await cancel(ana, created.id).expect(204);
    expect(res.text).toBe('');
    expect(readData('reservations').find((item) => item.id === created.id).status).toBe('cancelled');
    expect(readData('copies').find((copy) => copy.id === created.copyId).status).toBe('available');
  });

  it('cancels a pending reservation (no copy to free)', async () => {
    await cancel(ana, 3).expect(204); // reservation 3 = Ana, book 2, pending
    expect(readData('reservations').find((item) => item.id === 3).status).toBe('cancelled');
  });

  it('returns 409 for a reservation that is already cancelled', async () => {
    const res = await cancel(ana, 3).expect(409);
    expect(res.body.message).toBe('Reservation 3 is already cancelled');
  });

  it('returns 409 for a reservation that became a loan', async () => {
    const reservations = readData('reservations');
    reservations.find((item) => item.id === 1).status = 'fulfilled';
    writeData('reservations', reservations);
    await cancel(ana, 1).expect(409);
  });

  it("returns 403 for another student's reservation and changes nothing", async () => {
    const before = readData('reservations').find((item) => item.id === 2); // Dan's reservation
    const res = await cancel(ana, 2).expect(403);
    expect(res.body).toEqual({ success: false, message: 'You can only cancel your own reservations' });
    expect(readData('reservations').find((item) => item.id === 2)).toEqual(before);
  });

  it('returns 404 when the reservation does not exist', async () => {
    await cancel(ana, 9999).expect(404);
  });

  it.each(['abc', '0', '-1'])('returns 400 for the id "%s"', async (id) => {
    await cancel(ana, id).expect(400);
  });
});
