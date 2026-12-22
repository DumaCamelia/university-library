/**
 * Loans: registering a loan (the "service" layer).
 * The rules that need no files (dates, penalty) are in loanRules.js.
 */
const { readData, writeData } = require('../data/store');
const { HttpError } = require('../middleware/errors');
const { MAX_ACTIVE_LOANS, computeDueDate, extendDueDate, computePenalty } = require('./loanRules');

/** A loan is active until the book is returned: late and not returned still counts as active. */
const isActive = (loan) => loan.returnedAt === null;

/** The loan as the librarian sees it: with the title of the book and the code of the copy. */
const toLoanView = (loan) => {
  const copy = readData('copies').find((candidate) => candidate.id === loan.copyId);
  const book = readData('books').find((candidate) => candidate.id === copy?.bookId);
  return { ...loan, bookId: book?.id ?? null, bookTitle: book?.title ?? null, copyCode: copy?.code ?? null };
};

/**
 * Registers a loan: a student takes a copy for 14 days.
 * @param {{userId: number, copyId: number}} data ids already checked to be positive integers
 * @param {Date} [now] the current moment (a parameter, so tests can choose it)
 * @returns {object} the new loan
 * @throws {HttpError} 404 when the student or the copy does not exist;
 *   409 when the copy is not available or the student already has 5 active loans
 */
const registerLoan = ({ userId, copyId }, now = new Date()) => {
  const student = readData('users').find((user) => user.id === userId && user.role === 'student');
  if (!student) throw new HttpError(404, `Student ${userId} does not exist`);

  const copies = readData('copies');
  const copy = copies.find((candidate) => candidate.id === copyId);
  if (!copy) throw new HttpError(404, `Copy ${copyId} does not exist`);
  if (copy.status !== 'available') {
    throw new HttpError(409, `Copy ${copyId} is not available (status: ${copy.status})`);
  }

  const loans = readData('loans');
  const activeLoans = loans.filter((loan) => loan.userId === userId && isActive(loan)).length;
  if (activeLoans >= MAX_ACTIVE_LOANS) {
    throw new HttpError(409, `Student ${userId} already has ${activeLoans} active loans (maximum ${MAX_ACTIVE_LOANS})`);
  }

  const loan = {
    id: loans.reduce((max, candidate) => Math.max(max, candidate.id), 0) + 1,
    userId,
    copyId,
    loanedAt: now.toISOString(),
    dueDate: computeDueDate(now),
    returnedAt: null,
    extended: false,
    penalty: 0,
  };
  copy.status = 'borrowed';
  writeData('loans', [...loans, loan]);
  writeData('copies', copies);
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
  return toLoanView(loan);
};

/**
 * Extends a loan by 7 days. Only one extension per loan.
 * (A reservation by another student will block the extension in T5.3.)
 * @param {number} id the loan id
 * @returns {object} the loan, with the new due date
 * @throws {HttpError} 404 when the loan does not exist;
 *   409 when it was already returned or already extended once
 */
const extendLoan = (id) => {
  const loans = readData('loans');
  const loan = loans.find((candidate) => candidate.id === id);
  if (!loan) throw new HttpError(404, `Loan ${id} does not exist`);
  if (!isActive(loan)) throw new HttpError(409, `Loan ${id} was already returned`);
  if (loan.extended) throw new HttpError(409, `Loan ${id} was already extended once`);

  loan.dueDate = extendDueDate(loan.dueDate);
  loan.extended = true;
  writeData('loans', loans);
  return toLoanView(loan);
};

module.exports = { isActive, toLoanView, registerLoan, returnLoan, extendLoan };
