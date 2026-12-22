/**
 * Routes for the library staff, mounted under /api/librarian (the "route" layer).
 * Every route here needs a valid token AND the "librarian" role.
 */
const express = require('express');
const { HttpError } = require('../middleware/errors');
const { authenticate, requireRole } = require('../middleware/auth');
const { parseId } = require('../middleware/params');
const { validateBookInput } = require('../services/bookValidation');
const { createBook, updateBook } = require('../services/bookService');

const router = express.Router();

// 401 without a token, 403 for a student - for everything below
router.use(authenticate, requireRole('librarian'));

/**
 * POST /api/librarian/books - adds a book to the catalog (it starts with 0 copies).
 * Body: { title, authors[], isbn, domains[] } - all required
 * 201 created, 400 invalid data, 409 ISBN already in the catalog.
 */
router.post('/books', (req, res) => {
  const { errors, value } = validateBookInput(req.body);
  if (errors.length > 0) throw new HttpError(400, errors.join('; '));

  res.status(201).json({ success: true, book: createBook(value) });
});

/**
 * PATCH /api/librarian/books/:id - changes some fields of a book.
 * Body: any of { title, authors[], isbn, domains[] }, at least one.
 * 200 updated, 400 invalid id or data, 404 no such book, 409 ISBN belongs to another book.
 */
router.patch('/books/:id', (req, res) => {
  const id = parseId(req.params.id, 'book id');
  const { errors, value } = validateBookInput(req.body, { partial: true });
  if (errors.length > 0) throw new HttpError(400, errors.join('; '));

  res.json({ success: true, book: updateBook(id, value) });
});

module.exports = router;
