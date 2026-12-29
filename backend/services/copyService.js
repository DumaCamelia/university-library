/**
 * Physical copies of the books (the "service" layer).
 *
 * A copy has one of these statuses:
 * - available: on the shelf
 * - borrowed / reserved: set ONLY by the loan and reservation flows (F4, F5)
 * - lost: set by the librarian
 */
const { readData, writeData } = require('../data/store');
const { HttpError } = require('../middleware/errors');
const { paginate } = require('./pagination');
const { offerCopyToQueue } = require('./reservationQueue');

const STATUSES = ['available', 'borrowed', 'reserved', 'lost'];
// The statuses a librarian may set by hand
const MANUAL_STATUSES = ['available', 'lost'];
// A copy in one of these statuses is tied to a loan or a reservation: it cannot be changed by hand
const LOCKED_STATUSES = ['borrowed', 'reserved'];

const MAX_CODE_LENGTH = 30;
const CODE_PATTERN = /^[A-Z0-9-]+$/;

/** The copy as the librarian sees it: with the title of its book. */
const toCopyView = (copy, books = readData('books')) => ({
  ...copy,
  bookTitle: books.find((book) => book.id === copy.bookId)?.title ?? null,
});

/**
 * Next free code of a book, in the format LIB-0001-03 (book 1, copy 3).
 * The number continues after the highest one already used, so codes are never reused.
 */
const nextCode = (copies, bookId) => {
  const prefix = `LIB-${String(bookId).padStart(4, '0')}-`;
  const used = new Set(copies.map((copy) => copy.code));
  const highest = copies
    .filter((copy) => copy.bookId === bookId && copy.code.startsWith(prefix))
    .reduce((max, copy) => Math.max(max, Number(copy.code.slice(prefix.length)) || 0), 0);
  let number = highest + 1;
  while (used.has(`${prefix}${String(number).padStart(2, '0')}`)) number += 1;
  return `${prefix}${String(number).padStart(2, '0')}`;
};

/**
 * Checks the optional code sent for a new copy.
 * @returns {string|undefined} the normalized code (upper case), or undefined when none was sent
 * @throws {HttpError} 400 when the code is not a short text of letters, digits and hyphens
 */
const parseCode = (code) => {
  if (code === undefined) return undefined;
  const normalized = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!normalized || normalized.length > MAX_CODE_LENGTH || !CODE_PATTERN.test(normalized)) {
    throw new HttpError(400, `code must be 1-${MAX_CODE_LENGTH} characters: letters, digits and hyphens`);
  }
  return normalized;
};

/**
 * Adds a copy of a book, available on the shelf.
 * @param {number} bookId
 * @param {string} [code] a custom code; when missing, the next free one is generated
 * @returns {object} the new copy
 * @throws {HttpError} 404 when the book does not exist, 409 when the code is already used
 */
const createCopy = (bookId, code) => {
  if (!readData('books').some((book) => book.id === bookId)) {
    throw new HttpError(404, `Book ${bookId} does not exist`);
  }
  const copies = readData('copies');
  if (code && copies.some((copy) => copy.code === code)) {
    throw new HttpError(409, `A copy with code ${code} already exists`);
  }

  const id = copies.reduce((max, copy) => Math.max(max, copy.id), 0) + 1;
  const copy = { id, bookId, code: code ?? nextCode(copies, bookId), status: 'available' };
  writeData('copies', [...copies, copy]);
  // A new copy goes to the first student waiting for this book
  offerCopyToQueue(copy.id);
  return toCopyView(readData('copies').find((item) => item.id === id));
};

/**
 * Changes the status of a copy by hand: only "available" and "lost" are allowed.
 * @param {number} id
 * @param {unknown} status the new status, as sent by the client
 * @returns {object} the updated copy
 * @throws {HttpError} 400 for an unknown or not allowed status, 404 when the copy does not exist,
 *   409 when the copy is borrowed or reserved (it must be returned or cancelled first)
 */
const setCopyStatus = (id, status) => {
  if (!MANUAL_STATUSES.includes(status)) {
    throw new HttpError(400, `status must be one of: ${MANUAL_STATUSES.join(', ')}`);
  }
  const copies = readData('copies');
  const copy = copies.find((candidate) => candidate.id === id);
  if (!copy) throw new HttpError(404, `Copy ${id} does not exist`);
  if (LOCKED_STATUSES.includes(copy.status)) {
    throw new HttpError(409, `Copy ${id} is ${copy.status}: return the book or cancel the reservation first`);
  }

  copy.status = status;
  writeData('copies', copies);
  // A copy found again goes to the first student waiting for this book
  if (status === 'available') offerCopyToQueue(copy.id);
  return toCopyView(readData('copies').find((item) => item.id === id));
};

/**
 * The copies, optionally filtered by status and/or book, one page at a time.
 * @param {{status?: string, bookId?: number, page: number, limit: number}} options
 */
const listCopies = ({ status, bookId, page, limit }) => {
  const copies = readData('copies').filter(
    (copy) => (!status || copy.status === status) && (!bookId || copy.bookId === bookId)
  );
  const books = readData('books');
  const { items, pagination } = paginate(copies, page, limit);
  return { copies: items.map((copy) => toCopyView(copy, books)), pagination };
};

module.exports = { STATUSES, MANUAL_STATUSES, parseCode, createCopy, setCopyStatus, listCopies };
