/**
 * "My account" for students, mounted under /api/me (the "route" layer).
 * The student is always the one in the token: there is no userId in the URL, so nobody can read
 * another student's data.
 */
const express = require('express');
const { HttpError } = require('../middleware/errors');
const { authenticate, requireRole } = require('../middleware/auth');
const { queryText, readPagination } = require('../middleware/params');
const { LOAN_STATUSES, listLoans } = require('../services/loanService');
const { STATUSES: RESERVATION_STATUSES, listReservations } = require('../services/reservationService');

const router = express.Router();

// 401 without a token, 403 for a librarian - for everything below
router.use(authenticate, requireRole('student'));

/**
 * GET /api/me/loans - my loans, newest first: the active ones with their due date and the
 * penalty accumulated so far, and the history (returned loans, with the penalty that was paid).
 * Query parameters (optional): status (active | returned), page (default 1), limit (default 10, at most 50)
 */
router.get('/loans', (req, res) => {
  const status = queryText(req.query.status);
  if (status && !LOAN_STATUSES.includes(status)) {
    throw new HttpError(400, `Invalid status: "${status}" must be one of: ${LOAN_STATUSES.join(', ')}`);
  }
  const { page, limit } = readPagination(req.query);

  const { loans, pagination } = listLoans({ status, userId: req.user.id, page, limit });
  res.json({ success: true, loans, pagination, filters: { status: status || null } });
});

/**
 * GET /api/me/reservations - my reservations, newest first.
 * Query parameters (optional): status (pending | reserved | cancelled | fulfilled), page, limit
 */
router.get('/reservations', (req, res) => {
  const status = queryText(req.query.status);
  if (status && !RESERVATION_STATUSES.includes(status)) {
    throw new HttpError(400, `Invalid status: "${status}" must be one of: ${RESERVATION_STATUSES.join(', ')}`);
  }
  const { page, limit } = readPagination(req.query);

  const { reservations, pagination } = listReservations({ status, userId: req.user.id, page, limit });
  res.json({ success: true, reservations, pagination, filters: { status: status || null } });
});

module.exports = router;
