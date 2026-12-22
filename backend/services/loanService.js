/**
 * Loans: registering a loan (the "service" layer).
 * The rules that need no files (dates, penalty) are in loanRules.js.
 */
const { readData, writeData } = require('../data/store');
const { HttpError } = require('../middleware/errors');
const { MAX_ACTIVE_LOANS, computeDueDate } = require('./loanRules');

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

module.exports = { isActive, toLoanView, registerLoan };
