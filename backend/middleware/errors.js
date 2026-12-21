/**
 * Centralized error handling.
 * Every error response has the shape { success: false, message }.
 */

/** An error that carries its own HTTP status code. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** 404 - no route answered the request. */
const notFound = (req, res, next) =>
  next(new HttpError(404, `Route ${req.method} ${req.originalUrl} does not exist`));

/** Last middleware: it has 4 parameters, so Express treats it as the error handler. */
const errorHandler = (err, req, res, next) => {
  const status = err.status ?? 500; // express.json sets 400 (invalid JSON) / 413 (body too large)
  if (status >= 500) console.error(err); // details stay in the log only

  let message = err.message;
  if (err.type === 'entity.parse.failed') message = 'Invalid JSON in the request body';
  if (err.type === 'entity.too.large') message = 'The request body is too large';
  if (status >= 500) message = 'Internal server error';

  res.status(status).json({ success: false, message });
};

module.exports = { HttpError, notFound, errorHandler };
