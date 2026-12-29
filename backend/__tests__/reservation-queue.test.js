import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { readData, writeData } = require('../data/store.js');
const { notifications } = require('../services/notifier.js');
const queue = require('../services/reservationQueue.js');
const reservationService = require('../services/reservationService.js');
const loanService = require('../services/loanService.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
const eva = addUser(dataDir, { id: 4, name: 'Eva', email: 'eva@example.com', role: 'student' });
const ana = { id: 2, role: 'student' };
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });

const T0 = new Date('2026-03-01T10:00:00.000Z');
const hoursLater = (hours) => new Date(T0.getTime() + hours * 3600 * 1000);
const BOOK = 4;

const copiesOf = () => readData('copies').filter((item) => item.bookId === BOOK);
const reservation = (id) => readData('reservations').find((item) => item.id === id);
const copy = (id) => readData('copies').find((item) => item.id === id);
const setStatus = (predicate, status) => {
  const copies = readData('copies');
  copies.filter((item) => item.bookId === BOOK && predicate(item)).forEach((item) => (item.status = status));
  writeData('copies', copies);
};
const borrowAllCopies = () => setStatus(() => true, 'borrowed');
const loanRow = (copyId, dueDate) => ({ id: 1, userId: eva.id, copyId, loanedAt: T0.toISOString(), dueDate, returnedAt: null, extended: false, penalty: 0 });

let events;
beforeEach(() => {
  writeData('reservations', []);
  writeData('loans', []);
  setStatus(() => true, 'available');
  events = [];
  notifications.removeAllListeners();
  notifications.on('reservation-ready', (event) => events.push(['ready', event]));
  notifications.on('reservation-expired', (event) => events.push(['expired', event]));
});

afterAll(() => cleanup());

describe('the hold time', () => {
  it('a copy held for a student is held for 48 hours', () => {
    const created = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    expect(created.status).toBe('reserved');
    expect(created.expiresAt).toBe(hoursLater(48).toISOString());
  });

  it('a waiting reservation has no expiry yet', () => {
    borrowAllCopies();
    const created = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    expect(created).toMatchObject({ status: 'pending', copyId: null, expiresAt: null });
  });
});

describe('a returned copy goes to the first student in line', () => {
  it('serves the queue in the order the reservations were made', () => {
    borrowAllCopies();
    const loanCopy = copiesOf()[0];
    writeData('loans', [loanRow(loanCopy.id, hoursLater(24 * 14).toISOString())]);
    const first = reservationService.createReservation({ userId: 2, bookId: BOOK }, hoursLater(1));
    const second = reservationService.createReservation({ userId: 3, bookId: BOOK }, hoursLater(2));
    expect([first.status, second.status]).toEqual(['pending', 'pending']);

    loanService.returnLoan(1, hoursLater(3));

    expect(reservation(first.id)).toMatchObject({ status: 'reserved', copyId: loanCopy.id, expiresAt: hoursLater(3 + 48).toISOString() });
    expect(reservation(second.id).status).toBe('pending');
    expect(copy(loanCopy.id).status).toBe('reserved');
    expect(events).toEqual([['ready', expect.objectContaining({ userId: 2, bookId: BOOK, copyId: loanCopy.id })]]);
  });

  it('puts the copy back on the shelf when nobody waits', () => {
    borrowAllCopies();
    const loanCopy = copiesOf()[0];
    writeData('loans', [loanRow(loanCopy.id, hoursLater(24 * 14).toISOString())]);
    loanService.returnLoan(1, hoursLater(1));
    expect(copy(loanCopy.id).status).toBe('available');
    expect(events).toEqual([]);
  });

  it('works through the API: the librarian returns the book, the waiting student gets it', async () => {
    borrowAllCopies();
    const loanCopy = copiesOf()[0];
    writeData('loans', [loanRow(loanCopy.id, new Date(Date.now() + 86400000).toISOString())]);
    const waiting = (await request(app).post('/api/reservations').set(as(ana)).send({ bookId: BOOK }).expect(201)).body.reservation;
    expect(waiting.status).toBe('pending');

    await request(app).patch('/api/librarian/loans/1/return').set(as(librarian)).expect(200);

    const mine = await request(app).get('/api/me/reservations').set(as(ana)).expect(200);
    expect(mine.body.reservations[0]).toMatchObject({ status: 'reserved', copyCode: loanCopy.code });
    expect(mine.body.reservations[0].expiresAt).toEqual(expect.any(String));
  });
});

describe('cancelling, new copies and found copies feed the queue', () => {
  it('a cancelled reservation passes its copy to the next student', () => {
    const holder = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    setStatus((item) => item.id !== holder.copyId, 'borrowed');
    const waiting = reservationService.createReservation({ userId: 3, bookId: BOOK }, hoursLater(1));
    expect(waiting.status).toBe('pending');

    reservationService.cancelReservation({ id: holder.id, userId: 2 }, hoursLater(2));

    expect(reservation(holder.id).status).toBe('cancelled');
    expect(reservation(waiting.id)).toMatchObject({ status: 'reserved', copyId: holder.copyId });
    expect(copy(holder.copyId).status).toBe('reserved');
  });

  it('a new copy added by the librarian goes to the first waiting student', async () => {
    borrowAllCopies();
    const waiting = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    const res = await request(app).post(`/api/librarian/books/${BOOK}/copies`).set(as(librarian)).send({}).expect(201);
    expect(res.body.copy.status).toBe('reserved');
    expect(reservation(waiting.id)).toMatchObject({ status: 'reserved', copyId: res.body.copy.id });
  });

  it('a lost copy marked available again goes to the first waiting student', async () => {
    const lost = copiesOf()[0];
    await request(app).patch(`/api/librarian/copies/${lost.id}`).set(as(librarian)).send({ status: 'lost' }).expect(200);
    setStatus((item) => item.id !== lost.id, 'borrowed');
    const waiting = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);

    const res = await request(app).patch(`/api/librarian/copies/${lost.id}`).set(as(librarian)).send({ status: 'available' }).expect(200);

    expect(res.body.copy.status).toBe('reserved');
    expect(reservation(waiting.id).status).toBe('reserved');
  });
});

describe('expiry after 48 hours', () => {
  it('expires an unclaimed reservation and passes the copy to the next student', () => {
    const holder = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    setStatus((item) => item.id !== holder.copyId, 'borrowed');
    const waiting = reservationService.createReservation({ userId: 3, bookId: BOOK }, hoursLater(1));

    const expired = queue.expireReservations(hoursLater(49));

    expect(expired.map((item) => item.id)).toEqual([holder.id]);
    expect(reservation(holder.id).status).toBe('expired');
    expect(reservation(waiting.id)).toMatchObject({ status: 'reserved', copyId: holder.copyId, expiresAt: hoursLater(49 + 48).toISOString() });
    expect(events.map(([type, event]) => [type, event.userId])).toEqual([['expired', 2], ['ready', 3]]);
  });

  it('frees the copy when nobody is waiting', () => {
    const holder = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    queue.expireReservations(hoursLater(49));
    expect(copy(holder.copyId).status).toBe('available');
  });

  it('does not expire before the 48 hours have passed', () => {
    const holder = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    expect(queue.expireReservations(hoursLater(47))).toEqual([]);
    expect(reservation(holder.id).status).toBe('reserved');
  });

  it('refuses to lend an expired reservation and to cancel it', () => {
    const holder = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    expect(() => loanService.registerLoanFromReservation(holder.id, hoursLater(50))).toThrow(/status: expired/);
    expect(() => reservationService.cancelReservation({ id: holder.id, userId: 2 }, hoursLater(50))).toThrow(/already expired/);
  });

  it('lets the student reserve the book again after the reservation expired', () => {
    reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    const again = reservationService.createReservation({ userId: 2, bookId: BOOK }, hoursLater(60));
    expect(again.status).toBe('reserved');
  });

  it('an expired reservation no longer blocks the extension of a loan', () => {
    const loanCopy = copiesOf()[1];
    writeData('loans', [loanRow(loanCopy.id, hoursLater(24 * 14).toISOString())]);
    setStatus((item) => item.id === loanCopy.id, 'borrowed');
    reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    expect(() => loanService.extendLoan(1, hoursLater(24))).toThrow(/another student reserved/);
    expect(loanService.extendLoan(1, hoursLater(60)).extended).toBe(true);
  });

  it('shows the status "expired" in the librarian list', async () => {
    const holder = reservationService.createReservation({ userId: 2, bookId: BOOK }, new Date(Date.now() - 72 * 3600 * 1000));
    const res = await request(app).get('/api/librarian/reservations?status=expired').set(as(librarian)).expect(200);
    expect(res.body.reservations.map((item) => item.id)).toEqual([holder.id]);
  });
});

describe('a failing listener', () => {
  it('never breaks the request', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    notifications.on('reservation-ready', () => {
      throw new Error('mail server down');
    });
    borrowAllCopies();
    const waiting = reservationService.createReservation({ userId: 2, bookId: BOOK }, T0);
    const free = copiesOf()[0];
    setStatus((item) => item.id === free.id, 'available');
    expect(() => queue.offerCopyToQueue(free.id, T0)).not.toThrow();
    expect(reservation(waiting.id).status).toBe('reserved');
    vi.restoreAllMocks();
  });
});
