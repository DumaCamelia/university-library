/**
 * Public catalog routes, mounted under /api/books (the "route" layer).
 */
const express = require('express');
const { HttpError } = require('../middleware/errors');
const { getBook, searchBooks } = require('../services/bookService');

const router = express.Router();

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50; // the limit is capped on the server

/**
 * Normalizes a query string parameter.
 * If the parameter appears several times (?title=a&title=b), Express passes an array:
 * it is ignored, so .trim() is never called on an array.
 */
const queryText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Reads a positive integer from the query string (query values are always text).
 * A missing value gives the default; an invalid one is a 400 error.
 */
const queryPositiveInt = (value, name, defaultValue) => {
  const text = queryText(value);
  if (!text) return defaultValue;
  const number = Number(text);
  if (!Number.isInteger(number) || number < 1) {
    throw new HttpError(400, `Invalid ${name}: "${text}" must be a positive integer`);
  }
  return number;
};

/**
 * GET /api/books - the catalog, with the available copies of each book.
 * Query parameters (all optional, can be combined):
 * - title, author, isbn: search text contained in that field
 * - domain: only the books of that domain
 * - page (default 1), limit (default 10, at most 50)
 * Example: /api/books?domain=React&author=banks&page=1&limit=5
 */
router.get('/', (req, res) => {
  const filters = {
    title: queryText(req.query.title),
    author: queryText(req.query.author),
    isbn: queryText(req.query.isbn),
    domain: queryText(req.query.domain),
  };
  const page = queryPositiveInt(req.query.page, 'page', 1);
  const limit = Math.min(MAX_LIMIT, queryPositiveInt(req.query.limit, 'limit', DEFAULT_LIMIT));

  const { books, pagination } = searchBooks({ filters, page, limit });
  res.json({
    success: true,
    books,
    pagination,
    filters: {
      title: filters.title || null,
      author: filters.author || null,
      isbn: filters.isbn || null,
      domain: filters.domain || null,
    },
  });
});

/**
 * GET /api/books/:id - one book, with the number of available copies.
 * 400 when the id is not a positive integer, 404 when the book does not exist.
 */
router.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    throw new HttpError(400, `Invalid book id: "${req.params.id}" must be a positive integer`);
  }
  const book = getBook(id);
  if (!book) {
    throw new HttpError(404, `Book ${id} does not exist`);
  }
  res.json({ success: true, book });
});

module.exports = router;
