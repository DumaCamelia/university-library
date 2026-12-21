/**
 * Business logic for books (no req / res, no direct file access).
 * This is the "service" layer.
 */
const { readData } = require('../data/store');

/** Status of a copy that can be borrowed. */
const AVAILABLE = 'available';

/**
 * Adds the number of copies (total and available) to every book.
 * Pure function: it receives the lists and does not read any file.
 * @param {Array} books
 * @param {Array} copies
 * @returns {Array}
 */
const withAvailability = (books, copies) =>
  books.map((book) => {
    const own = copies.filter((copy) => copy.bookId === book.id);
    return {
      ...book,
      totalCopies: own.length,
      availableCopies: own.filter((copy) => copy.status === AVAILABLE).length,
    };
  });

/** The whole catalog, with the available copies of each book. */
const listBooks = () => withAvailability(readData('books'), readData('copies'));

module.exports = { withAvailability, listBooks };
