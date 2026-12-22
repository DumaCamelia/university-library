/**
 * Public catalog routes, mounted under /api/books (the "route" layer).
 */
const express = require('express');
const { HttpError } = require('../middleware/errors');
const { parseId, queryText, readPagination } = require('../middleware/params');
const { getBook, searchBooks } = require('../services/bookService');

const router = express.Router();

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
  const { page, limit } = readPagination(req.query);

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
  const id = parseId(req.params.id, 'book id');
  const book = getBook(id);
  if (!book) {
    throw new HttpError(404, `Book ${id} does not exist`);
  }
  res.json({ success: true, book });
});

module.exports = router;
