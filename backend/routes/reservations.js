/**
 * Reservations made by students, mounted under /api/reservations (the "route" layer).
 */
const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { parseBodyId, parseId } = require('../middleware/params');
const { createReservation, cancelReservation } = require('../services/reservationService');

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

/**
 * DELETE /api/reservations/:id - the student cancels THEIR reservation; a copy held for it is freed.
 * 204 cancelled, 400 invalid id, 403 not the owner, 404 no such reservation, 409 no longer active.
 */
router.delete('/:id', (req, res) => {
  cancelReservation({ id: parseId(req.params.id, 'reservation id'), userId: req.user.id });
  res.status(204).end();
});

module.exports = router;
