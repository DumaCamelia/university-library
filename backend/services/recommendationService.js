/**
 * Book recommendations for a student, based on the domains of the books they borrowed before.
 *
 * Every loan (returned or not) adds 1 to the weight of each domain of that book. A book the student
 * has not borrowed gets a score = the sum of the weights of its domains. Books already borrowed
 * or reserved by the student are never recommended. Best score first; on a tie, books with a free
 * copy first, then by title. A student without loans gets an empty list.
 */
const { readData } = require('../data/store');
const { withAvailability } = require('./bookService');
const { isActiveReservation } = require('./reservationService');

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;

/**
 * @param {number} userId
 * @param {number} [limit] how many books (1 to 20)
 * @returns {{basedOn: {domain: string, loans: number}[], recommendations: object[]}}
 */
const recommendBooks = (userId, limit = DEFAULT_LIMIT) => {
  const books = readData('books');
  const copies = readData('copies');
  const bookOfCopy = new Map(copies.map((copy) => [copy.id, copy.bookId]));

  const borrowedBookIds = new Set();
  const weights = new Map();
  readData('loans')
    .filter((loan) => loan.userId === userId)
    .forEach((loan) => {
      const book = books.find((candidate) => candidate.id === bookOfCopy.get(loan.copyId));
      if (!book) return;
      borrowedBookIds.add(book.id);
      book.domains.forEach((domain) => weights.set(domain, (weights.get(domain) ?? 0) + 1));
    });

  const reservedBookIds = new Set(
    readData('reservations').filter((item) => item.userId === userId && isActiveReservation(item)).map((item) => item.bookId)
  );

  const candidates = books.filter((book) => !borrowedBookIds.has(book.id) && !reservedBookIds.has(book.id));
  const recommendations = withAvailability(candidates, copies)
    .map((book) => {
      const matchedDomains = book.domains.filter((domain) => weights.has(domain));
      return { ...book, matchedDomains, score: matchedDomains.reduce((sum, domain) => sum + weights.get(domain), 0) };
    })
    .filter((book) => book.score > 0)
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        Number(b.availableCopies > 0) - Number(a.availableCopies > 0) ||
        a.title.localeCompare(b.title)
    )
    .slice(0, limit);

  const basedOn = [...weights.entries()]
    .map(([domain, loans]) => ({ domain, loans }))
    .toSorted((a, b) => b.loans - a.loans || a.domain.localeCompare(b.domain));
  return { basedOn, recommendations };
};

module.exports = { DEFAULT_LIMIT, MAX_LIMIT, recommendBooks };
