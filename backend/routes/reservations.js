/**
 * Reservations made by students, mounted under /api/reservations (the "route" layer).
 */
const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { parseBodyId } = require('../middleware/params');
const { createReservation } = require('../services/reservationService');

const router = express.Router();

// 401 without a token, 403 for a librarian - for everything below
router.use(authenticate, requireRole('student'));

/**
 * POST /api/reservations - the logged-in student reserves a book.
 * Body: { bookId }
 * 201 created: status "reserved" (a copy is held) or "pending" (no copy is free right now)
 * 400 invalid body, 404 no such book, 409 already reserved or already on loan.
 */
router.post('/', (req, res) => {
  const bookId = parseBodyId(req.body?.bookId, 'bookId');
  res.status(201).json({ success: true, reservation: createReservation({ userId: req.user.id, bookId }) });
});

module.exports = router;
