/**
 * Public catalog routes, mounted under /api/books (the "route" layer).
 */
const express = require('express');
const { listBooks } = require('../services/bookService');

const router = express.Router();

// GET /api/books - the books in the catalog, with the number of available copies
router.get('/', (req, res) => {
  const books = listBooks();
  res.json({ success: true, books, total: books.length });
});

module.exports = router;
