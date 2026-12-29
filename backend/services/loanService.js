/**
 * Loans: registering a loan (the "service" layer).
 * The rules that need no files (dates, penalty) are in loanRules.js.
 */
const { readData, writeData } = require('../data/store');
const { expireReservations, offerCopyToQueue } = require('./reservationQueue');
const { HttpError } = require('../middleware/errors');
const { paginate } = require('./pagination');
const { MAX_ACTIVE_LOANS, computeDueDate, extendDueDate, daysOverdue, computePenalty } = require('./loanRules');

/** A loan is active until the book is returned: late and not returned still counts as active. */
const isActive = (loan) => loan.returnedAt === null;

/** The loan as the librarian sees it: with the title of the book and the code of the copy. */
const toLoanView = (loan) => {
  const copy = readData('copies').find((candidate) => candidate.id === loan.copyId);
  const book = readData('books').find((candidate) => candidate.id === copy?.bookId);
  return { ...loan, bookId: book?.id ?? null, bookTitle: book?.title ?? null, copyCode: copy?.code ?? null };
};

/** @throws {HttpError} 409 when the student already has the maximum number of active loans */
const assertUnderLoanLimit = (loans, userId) => {
  const activeLoans = loans.filter((loan) => loan.userId === userId && isActive(loan)).length;
  if (activeLoans >= MAX_ACTIVE_LOANS) {
    throw new HttpError(409, `Student ${userId} already has ${activeLoans} active loans (maximum ${MAX_ACTIVE_LOANS})`);
  }
};

/** A new loan record starting at `now`, due in 14 days. */
const buildLoan = (loans, userId, copyId, now) => ({
  id: loans.reduce((max, candidate) => Math.max(max, candidate.id), 0) + 1,
  userId,
  copyId,
  loanedAt: now.toISOString(),
  dueDate: computeDueDate(now),
  returnedAt: null,
  extended: false,
  penalty: 0,
});

/**
 * Registers a loan: a student takes a copy for 14 days.
 * @param {{userId: number, copyId: number}} data ids already checked to be positive integers
 * @param {Date} [now] the current moment (a parameter, so tests can choose it)
 * @returns {object} the new loan
 * @throws {HttpError} 404 when the student or the copy does not exist;
 *   409 when the copy is not available or the student already has 5 active loans
 */
const registerLoan = ({ userId, copyId }, now = new Date()) => {
  expireReservations(now);
  const student = readData('users').find((user) => user.id === userId && user.role === 'student');
  if (!student) throw new HttpError(404, `Student ${userId} does not exist`);

  const copies = readData('copies');
  const copy = copies.find((candidate) => candidate.id === copyId);
  if (!copy) throw new HttpError(404, `Copy ${copyId} does not exist`);
  if (copy.status !== 'available') {
    throw new HttpError(409, `Copy ${copyId} is not available (status: ${copy.status})`);
  }

  const loans = readData('loans');
  assertUnderLoanLimit(loans, userId);

  const loan = buildLoan(loans, userId, copyId, now);
  copy.status = 'borrowed';
  writeData('loans', [...loans, loan]);
  writeData('copies', copies);
  return toLoanView(loan);
};

/**
 * Turns a reservation into a loan: the student comes to pick up the copy held for them.
 * @param {number} reservationId
 * @param {Date} [now]
 * @returns {object} the new loan
 * @throws {HttpError} 404 when the reservation does not exist;
 *   409 when it holds no copy (still pending, cancelled or already fulfilled)
 *   or the student already has 5 active loans
 */
const registerLoanFromReservation = (reservationId, now = new Date()) => {
  expireReservations(now);
  const reservations = readData('reservations');
  const reservation = reservations.find((item) => item.id === reservationId);
  if (!reservation) throw new HttpError(404, `Reservation ${reservationId} does not exist`);
  if (reservation.status !== 'reserved') {
    throw new HttpError(409, `Reservation ${reservationId} cannot become a loan (status: ${reservation.status})`);
  }

  const copies = readData('copies');
  const copy = copies.find((candidate) => candidate.id === reservation.copyId);
  if (!copy || copy.status !== 'reserved') {
    throw new HttpError(409, `The copy held for reservation ${reservationId} is not reserved any more`);
  }

  const loans = readData('loans');
  assertUnderLoanLimit(loans, reservation.userId);

  const loan = buildLoan(loans, reservation.userId, copy.id, now);
  copy.status = 'borrowed';
  reservation.status = 'fulfilled';
  writeData('loans', [...loans, loan]);
  writeData('copies', copies);
  writeData('reservations', reservations);
  return toLoanView(loan);
};

/**
 * Registers the return of a book: saves the return date and the penalty
 * (0.50 RON for each day of delay) and puts the copy back on the shelf.
 * @param {number} id the loan id
 * @param {Date} [now] the moment of the return (a parameter, so tests can choose it)
 * @returns {object} the closed loan, with its penalty
 * @throws {HttpError} 404 when the loan does not exist, 409 when it was already returned
 */
const returnLoan = (id, now = new Date()) => {
  expireReservations(now);
  const loans = readData('loans');
  const loan = loans.find((candidate) => candidate.id === id);
  if (!loan) throw new HttpError(404, `Loan ${id} does not exist`);
  if (!isActive(loan)) throw new HttpError(409, `Loan ${id} was already returned`);

  loan.returnedAt = now.toISOString();
  loan.penalty = computePenalty(loan.dueDate, now);

  const copies = readData('copies');
  const copy = copies.find((candidate) => candidate.id === loan.copyId);
  if (copy) copy.status = 'available';

  writeData('loans', loans);
  writeData('copies', copies);
  // The copy goes to the first student waiting for this book, if there is one
  if (copy) offerCopyToQueue(copy.id, now);
  return toLoanView(loan);
};

/**
 * Extends a loan by 7 days. Only one extension per loan, and only if nobody else reserved the book.
 * @param {number} id the loan id
 * @returns {object} the loan, with the new due date
 * @throws {HttpError} 404 when the loan does not exist;
 *   409 when it was already returned, already extended once, or another student reserved the book
 */
const extendLoan = (id, now = new Date()) => {
  expireReservations(now);
  const loans = readData('loans');
  const loan = loans.find((candidate) => candidate.id === id);
  if (!loan) throw new HttpError(404, `Loan ${id} does not exist`);
  if (!isActive(loan)) throw new HttpError(409, `Loan ${id} was already returned`);
  if (loan.extended) throw new HttpError(409, `Loan ${id} was already extended once`);

  // Someone else is waiting for this book (or holds another copy of it): no extension
  const bookId = readData('copies').find((copy) => copy.id === loan.copyId)?.bookId;
  const reservedByOther = readData('reservations').some(
    (item) => item.bookId === bookId && item.userId !== loan.userId && ['pending', 'reserved'].includes(item.status)
  );
  if (reservedByOther) {
    throw new HttpError(409, `Loan ${id} cannot be extended: another student reserved this book`);
  }

  loan.dueDate = extendDueDate(loan.dueDate);
  loan.extended = true;
  delete loan.reminderSentAt; // new due date: a new reminder will be sent
  writeData('loans', loans);
  return toLoanView(loan);
};

const LOAN_STATUSES = ['active', 'returned'];

/**
 * The loan for the lists: student, book and copy details, plus - for a book that is still out -
 * how late it is and the penalty accumulated so far (0.50 RON for each day of delay).
 * A returned loan keeps the penalty that was saved when it was returned.
 * @param {object} loan
 * @param {{users: Array, copies: Array, books: Array}} data the files, read once for the whole list
 * @param {Date} now
 */
const toListedLoan = (loan, { users, copies, books }, now) => {
  const copy = copies.find((candidate) => candidate.id === loan.copyId);
  const book = books.find((candidate) => candidate.id === copy?.bookId);
  const student = users.find((candidate) => candidate.id === loan.userId);
  const view = {
    ...loan,
    studentName: student?.name ?? null,
    studentEmail: student?.email ?? null,
    bookId: book?.id ?? null,
    bookTitle: book?.title ?? null,
    copyCode: copy?.code ?? null,
  };
  if (isActive(loan)) {
    view.daysOverdue = daysOverdue(loan.dueDate, now);
    view.accruedPenalty = computePenalty(loan.dueDate, now);
  }
  return view;
};

const readLoanData = () => ({ users: readData('users'), copies: readData('copies'), books: readData('books') });

/**
 * All the loans, newest first, optionally filtered, one page at a time.
 * @param {{status?: string, userId?: number|null, page: number, limit: number}} options
 *   status: "active" (not returned yet) or "returned"
 * @param {Date} [now]
 */
const listLoans = ({ status, userId, page, limit }, now = new Date()) => {
  const loans = readData('loans')
    .filter((loan) => !status || (status === 'active') === isActive(loan))
    .filter((loan) => !userId || loan.userId === userId)
    .toSorted((a, b) => b.loanedAt.localeCompare(a.loanedAt) || b.id - a.id);
  const { items, pagination } = paginate(loans, page, limit);
  const data = readLoanData();
  return { loans: items.map((loan) => toListedLoan(loan, data, now)), pagination };
};

/**
 * The overdue loans: not returned and past the due date, the oldest due date first.
 * @param {{page: number, limit: number}} options
 * @param {Date} [now]
 * @returns {{loans: Array, pagination: object, totalAccruedPenalty: number}}
 *   totalAccruedPenalty adds up ALL the overdue loans, not only the ones on this page
 */
const listOverdueLoans = ({ page, limit }, now = new Date()) => {
  const overdue = readData('loans')
    .filter((loan) => isActive(loan) && daysOverdue(loan.dueDate, now) > 0)
    .toSorted((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
  const totalAccruedPenalty =
    Math.round(overdue.reduce((sum, loan) => sum + computePenalty(loan.dueDate, now), 0) * 100) / 100;
  const { items, pagination } = paginate(overdue, page, limit);
  const data = readLoanData();
  return { loans: items.map((loan) => toListedLoan(loan, data, now)), pagination, totalAccruedPenalty };
};

module.exports = {
  LOAN_STATUSES,
  isActive,
  toLoanView,
  registerLoan,
  registerLoanFromReservation,
  returnLoan,
  extendLoan,
  listLoans,
  listOverdueLoans,
};
