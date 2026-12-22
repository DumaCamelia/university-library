/**
 * Loan rules as pure functions: due date, extension and late penalty.
 * They read no file and use no "current time" of their own: the dates are always passed in,
 * so every case (even 100 days late) can be tested without waiting.
 */

const LOAN_DAYS = 14; // length of a loan
const EXTENSION_DAYS = 7; // one extension adds this many days
const PENALTY_PER_DAY = 0.5; // RON for each day of delay
const MAX_ACTIVE_LOANS = 5; // per student (used when a loan is registered)

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Turns a Date or an ISO text into a Date.
 * @param {Date|string} value
 * @returns {Date} a NEW date (the argument is never changed)
 * @throws {TypeError} when the value is not a valid date
 */
const toDate = (value) => {
  if (typeof value !== 'string' && !(value instanceof Date)) {
    throw new TypeError(`Invalid date: ${String(value)}`);
  }
  const date = new Date(value instanceof Date ? value.getTime() : value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`Invalid date: ${String(value)}`);
  return date;
};

/**
 * Adds days to a date. A day is exactly 24 hours.
 * @param {Date|string} date
 * @param {number} days
 * @returns {string} the new date, as an ISO text
 */
const addDays = (date, days) => new Date(toDate(date).getTime() + days * DAY_MS).toISOString();

/**
 * The due date of a loan: 14 days after it starts.
 * @param {Date|string} loanedAt
 * @returns {string} ISO text
 */
const computeDueDate = (loanedAt) => addDays(loanedAt, LOAN_DAYS);

/**
 * The due date after an extension: 7 more days. Whether an extension is allowed is
 * decided elsewhere (only one extension, and not when another student reserved the book).
 * @param {Date|string} dueDate the current due date
 * @returns {string} ISO text
 */
const extendDueDate = (dueDate) => addDays(dueDate, EXTENSION_DAYS);

/**
 * How many days late a book is: every STARTED day of delay counts.
 * 0 when it is on time (the exact due moment is still on time).
 * @param {Date|string} dueDate
 * @param {Date|string} returnedAt the return date, or "now" for a book that is still out
 * @returns {number} a whole number, never negative
 */
const daysOverdue = (dueDate, returnedAt) => {
  const lateMs = toDate(returnedAt).getTime() - toDate(dueDate).getTime();
  return lateMs > 0 ? Math.ceil(lateMs / DAY_MS) : 0;
};

/**
 * The penalty in RON: 0.50 RON for each day of delay.
 * @param {Date|string} dueDate
 * @param {Date|string} returnedAt
 * @returns {number} RON, with at most 2 decimals
 */
const computePenalty = (dueDate, returnedAt) =>
  Math.round(daysOverdue(dueDate, returnedAt) * PENALTY_PER_DAY * 100) / 100;

module.exports = {
  LOAN_DAYS,
  EXTENSION_DAYS,
  PENALTY_PER_DAY,
  MAX_ACTIVE_LOANS,
  addDays,
  computeDueDate,
  extendDueDate,
  daysOverdue,
  computePenalty,
};
