/**
 * Routes for the library staff, mounted under /api/librarian (the "route" layer).
 * Every route here needs a valid token AND the "librarian" role.
 */
const express = require('express');
const { HttpError } = require('../middleware/errors');
const { authenticate, requireRole } = require('../middleware/auth');
const { parseId, parseBodyId, queryText, queryPositiveInt, readPagination } = require('../middleware/params');
const { validateBookInput } = require('../services/bookValidation');
const { lookupIsbn, prepareImport } = require('../services/openLibraryService');
const { createBook, updateBook } = require('../services/bookService');
const { STATUSES, parseCode, createCopy, setCopyStatus, listCopies } = require('../services/copyService');
const { listStudents } = require('../services/userService');
const { STATUSES: RESERVATION_STATUSES, listReservations } = require('../services/reservationService');
const { sendDueReminders } = require('../services/reminderService');
const { getStatistics, DEFAULT_TOP, DEFAULT_MONTHS } = require('../services/statsService');
const { LOAN_STATUSES, registerLoan, registerLoanFromReservation, returnLoan, extendLoan, listLoans, listOverdueLoans } = require('../services/loanService');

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
 * GET /api/librarian/books/lookup?isbn=... - what Open Library knows about an ISBN (nothing is saved).
 * 200 { book: { title, authors, isbn, domains, coverUrl } }, 400 invalid ISBN,
 * 404 unknown to Open Library, 502 Open Library not available.
 */
router.get('/books/lookup', async (req, res) => {
  res.json({ success: true, book: await lookupIsbn(queryText(req.query.isbn)) });
});

/**
 * POST /api/librarian/books/import - adds a book to the catalog using Open Library data.
 * Body: { isbn, domains? } - domains are used when Open Library has no subjects (or to replace them).
 * 201 created (with coverUrl), 400 invalid ISBN or incomplete book, 404, 409 ISBN already in the catalog,
 * 502 Open Library not available.
 */
router.post('/books/import', async (req, res) => {
  const fields = await prepareImport(req.body?.isbn, req.body?.domains);
  res.status(201).json({ success: true, book: createBook(fields) });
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

/**
 * POST /api/librarian/books/:id/copies - adds a copy of a book, available on the shelf.
 * Body (optional): { code } - a custom code; by default the next one is generated (LIB-0001-03).
 * 201 created, 400 invalid id or code, 404 no such book, 409 code already used.
 */
router.post('/books/:id/copies', (req, res) => {
  const bookId = parseId(req.params.id, 'book id');
  const code = parseCode(req.body?.code);
  res.status(201).json({ success: true, copy: createCopy(bookId, code) });
});

/**
 * PATCH /api/librarian/copies/:id - changes the status of a copy.
 * Body: { status: "available" | "lost" }
 * 200 updated, 400 invalid id or status, 404 no such copy, 409 the copy is borrowed or reserved.
 */
router.patch('/copies/:id', (req, res) => {
  const id = parseId(req.params.id, 'copy id');
  res.json({ success: true, copy: setCopyStatus(id, req.body?.status) });
});

/**
 * GET /api/librarian/copies - the copies of all books.
 * Query parameters (optional): status, bookId, page (default 1), limit (default 10, at most 50)
 * Example: /api/librarian/copies?status=lost&bookId=3
 */
router.get('/copies', (req, res) => {
  const status = queryText(req.query.status);
  if (status && !STATUSES.includes(status)) {
    throw new HttpError(400, `Invalid status: "${status}" must be one of: ${STATUSES.join(', ')}`);
  }
  const bookId = queryPositiveInt(req.query.bookId, 'bookId', null);
  const { page, limit } = readPagination(req.query);

  const { copies, pagination } = listCopies({ status, bookId, page, limit });
  res.json({ success: true, copies, pagination, filters: { status: status || null, bookId } });
});

/**
 * GET /api/librarian/students - the student accounts (public data only).
 * Query parameters (optional): page (default 1), limit (default 10, at most 50)
 */
router.get('/students', (req, res) => {
  const { students, pagination } = listStudents(readPagination(req.query));
  res.json({ success: true, students, pagination });
});

/**
 * POST /api/librarian/loans - registers a loan: a student takes a copy for 14 days.
 * Body: { userId, copyId } for a copy taken from the shelf,
 *    or { reservationId } when the student picks up a copy held for their reservation.
 * 201 created, 400 invalid body, 404 no such student, copy or reservation,
 * 409 the copy is not available, the reservation holds no copy, or the student already has 5 active loans.
 */
router.post('/loans', (req, res) => {
  const body = req.body ?? {};
  if (body.reservationId !== undefined) {
    if (body.userId !== undefined || body.copyId !== undefined) {
      throw new HttpError(400, 'Send either reservationId, or userId and copyId');
    }
    const reservationId = parseBodyId(body.reservationId, 'reservationId');
    return res.status(201).json({ success: true, loan: registerLoanFromReservation(reservationId) });
  }

  const userId = parseBodyId(body.userId, 'userId');
  const copyId = parseBodyId(body.copyId, 'copyId');
  res.status(201).json({ success: true, loan: registerLoan({ userId, copyId }) });
});

/**
 * PATCH /api/librarian/loans/:id/return - registers the return of a book.
 * The penalty (0.50 RON for each day of delay) is calculated and saved, and the copy becomes available.
 * 200 returned, 400 invalid id, 404 no such loan, 409 already returned.
 */
router.patch('/loans/:id/return', (req, res) => {
  const id = parseId(req.params.id, 'loan id');
  res.json({ success: true, loan: returnLoan(id) });
});

/**
 * PATCH /api/librarian/loans/:id/extend - extends a loan by 7 days (only once).
 * 200 extended, 400 invalid id, 404 no such loan, 409 already returned or already extended.
 */
router.patch('/loans/:id/extend', (req, res) => {
  const id = parseId(req.params.id, 'loan id');
  res.json({ success: true, loan: extendLoan(id) });
});

/**
 * GET /api/librarian/loans - all the loans, newest first.
 * Query parameters (optional): status (active | returned), userId, page (default 1), limit (default 10, at most 50)
 * For a book that is still out, each loan shows daysOverdue and accruedPenalty.
 */
router.get('/loans', (req, res) => {
  const status = queryText(req.query.status);
  if (status && !LOAN_STATUSES.includes(status)) {
    throw new HttpError(400, `Invalid status: "${status}" must be one of: ${LOAN_STATUSES.join(', ')}`);
  }
  const userId = queryPositiveInt(req.query.userId, 'userId', null);
  const { page, limit } = readPagination(req.query);

  const { loans, pagination } = listLoans({ status, userId, page, limit });
  res.json({ success: true, loans, pagination, filters: { status: status || null, userId } });
});

/**
 * GET /api/librarian/loans/overdue - the loans past their due date and not returned,
 * with the penalty accumulated so far and the total for all of them.
 * Query parameters (optional): page (default 1), limit (default 10, at most 50)
 */
router.get('/loans/overdue', (req, res) => {
  const { loans, pagination, totalAccruedPenalty } = listOverdueLoans(readPagination(req.query));
  res.json({ success: true, loans, pagination, totalAccruedPenalty });
});

/**
 * GET /api/librarian/reservations - all the reservations, newest first.
 * Query parameters (optional): status (pending | reserved | cancelled | fulfilled | expired), bookId, page, limit
 */
router.get('/reservations', (req, res) => {
  const status = queryText(req.query.status);
  if (status && !RESERVATION_STATUSES.includes(status)) {
    throw new HttpError(400, `Invalid status: "${status}" must be one of: ${RESERVATION_STATUSES.join(', ')}`);
  }
  const bookId = queryPositiveInt(req.query.bookId, 'bookId', null);
  const { page, limit } = readPagination(req.query);

  const { reservations, pagination } = listReservations({ status, bookId, page, limit });
  res.json({ success: true, reservations, pagination, filters: { status: status || null, bookId } });
});

/**
 * GET /api/librarian/stats - most borrowed books, loans per month and the delay rate.
 * Query parameters (optional): top (how many books, default 5, at most 20),
 * months (default 12, at most 36)
 * 200 { mostBorrowedBooks, loansPerMonth, delay: { totalLoans, lateLoans, rate } }, 400 invalid parameter
 */
router.get('/stats', (req, res) => {
  const top = queryPositiveInt(req.query.top, 'top', DEFAULT_TOP);
  const months = queryPositiveInt(req.query.months, 'months', DEFAULT_MONTHS);
  res.json({ success: true, ...getStatistics({ top, months }) });
});

/**
 * POST /api/librarian/reminders/run - sends the due-date reminders now (the daily job does the same).
 * 200 { enabled, sent, failed }; enabled is false when no SMTP server is configured.
 */
router.post('/reminders/run', async (req, res) => {
  res.json({ success: true, ...(await sendDueReminders()) });
});

module.exports = router;
