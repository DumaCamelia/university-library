/**
 * Notifications: a tiny event hub.
 * The services announce events ("a copy is ready for you"); listeners decide what to do with them
 * (the default listener writes a log line; the reminder e-mails of T8.5 listen too).
 */
const { EventEmitter } = require('events');

const notifications = new EventEmitter();

// Default listener: one log line, except in tests where the output would be noise
if (process.env.NODE_ENV !== 'test') {
  notifications.on('reservation-ready', ({ userId, bookId, expiresAt }) => {
    console.log(`[notification] student ${userId}: a copy of book ${bookId} is ready, hold until ${expiresAt}`);
  });
  notifications.on('reservation-expired', ({ userId, bookId }) => {
    console.log(`[notification] student ${userId}: the reservation for book ${bookId} expired`);
  });
}

/** Announces an event to every listener. A failing listener must never break the request. */
const notify = (type, payload) => {
  try {
    notifications.emit(type, payload);
  } catch (error) {
    console.error(`Notification listener failed for "${type}":`, error.message);
  }
};

module.exports = { notifications, notify };
