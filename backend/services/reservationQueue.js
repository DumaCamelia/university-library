/**
 * The reservation queue.
 *
 * A reservation waits ("pending") while every copy of the book is taken. When a copy comes back
 * (or is cancelled, or expires, or a new copy is added) it goes to the FIRST waiting student, by
 * creation time. That student has HOLD_HOURS hours to pick it up; after that the reservation
 * expires and the copy goes to the next student in line.
 *
 * This module only needs the data layer, so loans and reservations can both use it.
 */
const { readData, writeData } = require('../data/store');
const { notify } = require('./notifier');

const HOLD_HOURS = 48;

/** The moment until which a copy is held for a student. */
const holdUntil = (now) => new Date(now.getTime() + HOLD_HOURS * 3600 * 1000).toISOString();

/**
 * Gives a free copy to the first pending reservation of its book (works on the arrays in memory,
 * the caller saves them).
 * @param {object} copy a copy that has just become free
 * @param {object[]} reservations all the reservations
 * @param {Date} now
 * @returns {object|null} the reservation that got the copy, or null when nobody is waiting
 */
const assignFreeCopy = (copy, reservations, now) => {
  const next = reservations
    .filter((item) => item.status === 'pending' && item.bookId === copy.bookId)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id)[0];
  if (!next) return null;
  copy.status = 'reserved';
  next.status = 'reserved';
  next.copyId = copy.id;
  next.expiresAt = holdUntil(now);
  return next;
};

/** Tells the students whose reservation just got a copy. */
const notifyReady = (readyReservations) => {
  readyReservations.filter(Boolean).forEach((item) => {
    notify('reservation-ready', {
      reservationId: item.id,
      userId: item.userId,
      bookId: item.bookId,
      copyId: item.copyId,
      expiresAt: item.expiresAt,
    });
  });
};

/**
 * Expires the reservations whose hold time has passed and hands their copies to the next in line.
 * Called at the start of every operation that reads or changes reservations, so no timer is needed.
 * @param {Date} [now]
 * @returns {object[]} the reservations that expired
 */
const expireReservations = (now = new Date()) => {
  const reservations = readData('reservations');
  const nowIso = now.toISOString();
  const expired = reservations.filter((item) => item.status === 'reserved' && item.expiresAt && item.expiresAt <= nowIso);
  if (expired.length === 0) return [];

  const copies = readData('copies');
  const ready = [];
  expired.forEach((item) => {
    item.status = 'expired';
    const copy = copies.find((candidate) => candidate.id === item.copyId);
    if (copy && copy.status === 'reserved') {
      copy.status = 'available';
      ready.push(assignFreeCopy(copy, reservations, now));
    }
  });
  writeData('reservations', reservations);
  writeData('copies', copies);

  expired.forEach((item) => notify('reservation-expired', { reservationId: item.id, userId: item.userId, bookId: item.bookId }));
  notifyReady(ready);
  return expired;
};

/**
 * A copy has become free: give it to the queue, or leave it on the shelf.
 * Reads and writes the files itself (for callers that have not loaded the reservations).
 * @param {number} copyId
 * @param {Date} [now]
 */
const offerCopyToQueue = (copyId, now = new Date()) => {
  const copies = readData('copies');
  const copy = copies.find((candidate) => candidate.id === copyId);
  if (!copy || copy.status !== 'available') return null;
  const reservations = readData('reservations');
  const ready = assignFreeCopy(copy, reservations, now);
  if (!ready) return null;
  writeData('reservations', reservations);
  writeData('copies', copies);
  notifyReady([ready]);
  return ready;
};

module.exports = { HOLD_HOURS, holdUntil, assignFreeCopy, notifyReady, expireReservations, offerCopyToQueue };
