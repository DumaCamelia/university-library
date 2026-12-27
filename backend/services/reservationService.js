/**
 * Reservations (the "service" layer).
 *
 * A reservation has one of these statuses:
 * - reserved:  a copy is held for the student
 * - pending:   no copy was free, the reservation waits
 * - cancelled: the student cancelled it
 * - fulfilled: the student came and the reservation became a loan
 */
const { readData, writeData } = require('../data/store');
const { HttpError } = require('../middleware/errors');
const { isActive: isActiveLoan } = require('./loanService');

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
    expiresAt: null,
  };
  writeData('reservations', [...reservations, reservation]);
  if (freeCopy) writeData('copies', copies);
  return toReservationView(reservation);
};

module.exports = { isActiveReservation, toReservationView, createReservation };
