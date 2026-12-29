/**
 * Reservations (the "service" layer).
 *
 * A reservation has one of these statuses:
 * - reserved:  a copy is held for the student for 48 hours (see expiresAt)
 * - pending:   no copy was free, the reservation waits in the queue (first created, first served)
 * - cancelled: the student cancelled it
 * - fulfilled: the student came and the reservation became a loan
 * - expired:   the student did not come in 48 hours; the copy went to the next student
 */
const { readData, writeData } = require('../data/store');
const { HttpError } = require('../middleware/errors');
const { isActive: isActiveLoan } = require('./loanService');
const { paginate } = require('./pagination');
const { holdUntil, expireReservations, offerCopyToQueue } = require('./reservationQueue');

const STATUSES = ['pending', 'reserved', 'cancelled', 'fulfilled', 'expired'];

/** A reservation is active while it waits or holds a copy. */
const isActiveReservation = (reservation) => ['pending', 'reserved'].includes(reservation.status);

/** The reservation with the title of its book and the code of its copy (when it holds one). */
const toReservationView = (reservation, books = readData('books'), copies = readData('copies')) => ({
  ...reservation,
  bookTitle: books.find((book) => book.id === reservation.bookId)?.title ?? null,
  copyCode: copies.find((copy) => copy.id === reservation.copyId)?.code ?? null,
});

/**
 * A student reserves a book. If a copy is free it is held for the student
 * (status "reserved"); otherwise the reservation waits (status "pending").
 * @param {{userId: number, bookId: number}} data
 * @param {Date} [now]
 * @returns {object} the new reservation
 * @throws {HttpError} 404 when the book does not exist;
 *   409 when the student already reserved this book or already has a copy of it on loan
 */
const createReservation = ({ userId, bookId }, now = new Date()) => {
  expireReservations(now);
  if (!readData('books').some((book) => book.id === bookId)) {
    throw new HttpError(404, `Book ${bookId} does not exist`);
  }

  const reservations = readData('reservations');
  if (reservations.some((item) => item.userId === userId && item.bookId === bookId && isActiveReservation(item))) {
    throw new HttpError(409, `You already have an active reservation for book ${bookId}`);
  }

  const copies = readData('copies');
  const bookCopyIds = new Set(copies.filter((copy) => copy.bookId === bookId).map((copy) => copy.id));
  const borrowing = readData('loans').some(
    (loan) => loan.userId === userId && isActiveLoan(loan) && bookCopyIds.has(loan.copyId)
  );
  if (borrowing) throw new HttpError(409, `You already have a copy of book ${bookId} on loan`);

  const freeCopy = copies.find((copy) => copy.bookId === bookId && copy.status === 'available');
  if (freeCopy) freeCopy.status = 'reserved';

  const reservation = {
    id: reservations.reduce((max, item) => Math.max(max, item.id), 0) + 1,
    userId,
    bookId,
    copyId: freeCopy ? freeCopy.id : null,
    status: freeCopy ? 'reserved' : 'pending',
    createdAt: now.toISOString(),
    expiresAt: freeCopy ? holdUntil(now) : null,
  };
  writeData('reservations', [...reservations, reservation]);
  if (freeCopy) writeData('copies', copies);
  return toReservationView(reservation);
};

/**
 * A student cancels one of THEIR reservations. A copy held for it goes back on the shelf.
 * @param {{id: number, userId: number}} data
 * @param {Date} [now]
 * @throws {HttpError} 404 when the reservation does not exist, 403 when it belongs to another student,
 *   409 when it is no longer active (already cancelled or already turned into a loan)
 */
const cancelReservation = ({ id, userId }, now = new Date()) => {
  expireReservations(now);
  const reservations = readData('reservations');
  const reservation = reservations.find((item) => item.id === id);
  if (!reservation) throw new HttpError(404, `Reservation ${id} does not exist`);
  if (reservation.userId !== userId) throw new HttpError(403, 'You can only cancel your own reservations');
  if (!isActiveReservation(reservation)) {
    throw new HttpError(409, `Reservation ${id} is already ${reservation.status}`);
  }

  if (reservation.copyId) {
    const copies = readData('copies');
    const copy = copies.find((item) => item.id === reservation.copyId);
    if (copy && copy.status === 'reserved') {
      copy.status = 'available';
      writeData('copies', copies);
    }
  }
  reservation.status = 'cancelled';
  writeData('reservations', reservations);
  // The copy that was held goes to the next student in line
  if (reservation.copyId) offerCopyToQueue(reservation.copyId, now);
};

/**
 * The reservations, newest first, optionally filtered, one page at a time.
 * @param {{status?: string, bookId?: number|null, userId?: number|null, page: number, limit: number}} options
 */
const listReservations = ({ status, bookId, userId, page, limit }, now = new Date()) => {
  expireReservations(now);
  const reservations = readData('reservations')
    .filter((item) => (!status || item.status === status) && (!bookId || item.bookId === bookId) && (!userId || item.userId === userId))
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const { items, pagination } = paginate(reservations, page, limit);
  const books = readData('books');
  const copies = readData('copies');
  const users = readData('users');
  return {
    reservations: items.map((item) => ({
      ...toReservationView(item, books, copies),
      studentName: users.find((user) => user.id === item.userId)?.name ?? null,
    })),
    pagination,
  };
};

module.exports = { STATUSES, isActiveReservation, toReservationView, createReservation, cancelReservation, listReservations };
