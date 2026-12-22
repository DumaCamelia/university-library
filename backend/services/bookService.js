/**
 * Business logic for books (no req / res, no direct file access).
 * This is the "service" layer.
 */
const { readData, writeData } = require('../data/store');
const { HttpError } = require('../middleware/errors');
const { cleanIsbn } = require('./isbn');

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

/**
 * One book of the catalog, with its available copies.
 * @param {number} id
 * @returns {object|undefined} undefined when the book does not exist
 */
const getBook = (id) => listBooks().find((book) => book.id === id);

/**
 * Adds a book to the catalog.
 * @param {{title: string, authors: string[], isbn: string, domains: string[]}} data already validated
 * @returns {object} the new book, with 0 copies
 * @throws {HttpError} 409 when the ISBN is already in the catalog
 */
const createBook = (data) => {
  const books = readData('books');
  assertIsbnFree(books, data.isbn);
  const id = books.reduce((max, book) => Math.max(max, book.id), 0) + 1;
  const book = { id, title: data.title, authors: data.authors, isbn: data.isbn, domains: data.domains };
  writeData('books', [...books, book]);
  return getBook(id);
};

/**
 * Updates the given fields of a book; the others stay as they are.
 * @param {number} id
 * @param {object} changes already validated, only the fields to change
 * @returns {object} the updated book, with its availability
 * @throws {HttpError} 404 when the book does not exist, 409 when the ISBN belongs to another book
 */
const updateBook = (id, changes) => {
  const books = readData('books');
  const index = books.findIndex((book) => book.id === id);
  if (index === -1) throw new HttpError(404, `Book ${id} does not exist`);
  if (changes.isbn) assertIsbnFree(books, changes.isbn, id);
  books[index] = { ...books[index], ...changes };
  writeData('books', books);
  return getBook(id);
};

/** The ISBN must not belong to another book (the book with id `exceptId` may keep its own). */
const assertIsbnFree = (books, isbn, exceptId) => {
  const taken = books.some((book) => book.id !== exceptId && cleanIsbn(book.isbn) === isbn);
  if (taken) throw new HttpError(409, `A book with ISBN ${isbn} already exists`);
};

/** Lower-cases a text so that searches ignore letter case. */
const normalize = (text) => String(text).toLowerCase();

/** Removes hyphens and spaces, so "978-1491954461" matches "9781491954461". */
const normalizeIsbn = (isbn) => normalize(isbn).replace(/[-\s]/g, '');

/**
 * Filters the books. Every filter is optional and the filters can be combined.
 * - title, author, isbn: the text is contained in the field (ignoring case)
 * - domain: the book belongs to that domain (exact match, ignoring case)
 * Pure function: it does not read any file.
 * @param {Array} books
 * @param {{title?: string, author?: string, isbn?: string, domain?: string}} filters
 * @returns {Array}
 */
const filterBooks = (books, { title, author, isbn, domain } = {}) =>
  books.filter(
    (book) =>
      (!title || normalize(book.title).includes(normalize(title))) &&
      (!author || book.authors.some((name) => normalize(name).includes(normalize(author)))) &&
      (!isbn || normalizeIsbn(book.isbn).includes(normalizeIsbn(isbn))) &&
      (!domain || book.domains.some((name) => normalize(name) === normalize(domain)))
  );

/**
 * Returns one page of a list, plus the pagination details.
 * Pure function.
 * @param {Array} items
 * @param {number} page 1-based page number
 * @param {number} limit items per page
 * @returns {{items: Array, pagination: {page: number, limit: number, total: number, pages: number}}}
 */
const paginate = (items, page, limit) => {
  const total = items.length;
  const start = (page - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
};

/**
 * The catalog, with the available copies of each book, filtered and paginated.
 * @param {{filters?: object, page: number, limit: number}} options
 */
const searchBooks = ({ filters, page, limit }) => {
  const books = filterBooks(listBooks(), filters);
  const { items, pagination } = paginate(books, page, limit);
  return { books: items, pagination };
};

module.exports = { withAvailability, listBooks, getBook, createBook, updateBook, filterBooks, paginate, searchBooks };
