/**
 * Statistics for the librarian: most borrowed books, loans per month and the delay rate.
 * Everything is computed from the loans on every request (the data is small), and the
 * current moment is a parameter, so the tests can choose it.
 */
const { readData } = require('../data/store');
const { HttpError } = require('../middleware/errors');
const { daysOverdue } = require('./loanRules');

const DEFAULT_TOP = 5;
const MAX_TOP = 20;
const DEFAULT_MONTHS = 12;
const MAX_MONTHS = 36;

/** "2026-03" for a date (UTC). */
const monthKey = (date) => date.toISOString().slice(0, 7);

/**
 * The most borrowed books, by number of loans of any of their copies (returned loans count too).
 * @param {number} limit how many books
 * @returns {{bookId: number, title: string, loans: number}[]} most borrowed first, then by title
 */
const mostBorrowedBooks = (limit) => {
  const books = readData('books');
  const copyToBook = new Map(readData('copies').map((copy) => [copy.id, copy.bookId]));
  const counts = new Map();
  readData('loans').forEach((loan) => {
    const bookId = copyToBook.get(loan.copyId);
    if (bookId !== undefined) counts.set(bookId, (counts.get(bookId) ?? 0) + 1);
  });
  return [...counts.entries()]
    .map(([bookId, loans]) => ({ bookId, title: books.find((book) => book.id === bookId)?.title ?? null, loans }))
    .toSorted((a, b) => b.loans - a.loans || String(a.title).localeCompare(String(b.title)))
    .slice(0, limit);
};

/**
 * The number of loans started in each of the last `months` months, the current one included.
 * Months without loans show 0, so a chart has no holes.
 * @param {number} months
 * @param {Date} now
 * @returns {{month: string, loans: number}[]} oldest month first
 */
const loansPerMonth = (months, now) => {
  const keys = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    keys.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  }
  const counts = new Map(keys.map((key) => [key, 0]));
  readData('loans').forEach((loan) => {
    const key = loan.loanedAt.slice(0, 7);
    if (counts.has(key)) counts.set(key, counts.get(key) + 1);
  });
  return keys.map((month) => ({ month, loans: counts.get(month) }));
};

/**
 * The share of loans that were late: returned after the due date, or still not returned
 * and already past it. rate is a number from 0 to 1 (0 when there are no loans).
 * @param {Date} now
 * @returns {{totalLoans: number, lateLoans: number, rate: number}}
 */
const delayRate = (now) => {
  const loans = readData('loans');
  const lateLoans = loans.filter((loan) => daysOverdue(loan.dueDate, loan.returnedAt ?? now) > 0).length;
  const rate = loans.length === 0 ? 0 : Math.round((lateLoans / loans.length) * 1000) / 1000;
  return { totalLoans: loans.length, lateLoans, rate };
};

/**
 * All the statistics in one answer.
 * @param {{top?: number, months?: number}} options
 * @param {Date} [now]
 */
const getStatistics = ({ top = DEFAULT_TOP, months = DEFAULT_MONTHS } = {}, now = new Date()) => {
  if (!Number.isInteger(top) || top < 1 || top > MAX_TOP) {
    throw new HttpError(400, `top must be a whole number from 1 to ${MAX_TOP}`);
  }
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) {
    throw new HttpError(400, `months must be a whole number from 1 to ${MAX_MONTHS}`);
  }
  return {
    mostBorrowedBooks: mostBorrowedBooks(top),
    loansPerMonth: loansPerMonth(months, now),
    delay: delayRate(now),
  };
};

module.exports = { DEFAULT_TOP, DEFAULT_MONTHS, mostBorrowedBooks, loansPerMonth, delayRate, getStatistics };
