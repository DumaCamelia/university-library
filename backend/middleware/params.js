/**
 * Helpers for reading route parameters.
 */
const { HttpError } = require('./errors');

/**
 * Reads an id from the URL (always text) and checks it is a positive integer.
 * @param {string} value the raw route parameter
 * @param {string} label used in the error message, for example "book id"
 * @returns {number}
 * @throws {HttpError} 400 when the value is not a positive integer
 */
const parseId = (value, label) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) {
    throw new HttpError(400, `Invalid ${label}: "${value}" must be a positive integer`);
  }
  return id;
};

module.exports = { parseId };
