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

/**
 * Checks an id sent in a JSON body: it must be a number that is a positive integer.
 * @param {unknown} value
 * @param {string} name the field name, used in the error message
 * @returns {number}
 * @throws {HttpError} 400 when it is missing or not a positive integer
 */
const parseBodyId = (value, name) => {
  if (!Number.isInteger(value) || value < 1) {
    throw new HttpError(400, `${name} is required and must be a positive integer`);
  }
  return value;
};

/**
 * Normalizes a query string parameter.
 * If the parameter appears several times (?title=a&title=b), Express passes an array:
 * it is ignored, so .trim() is never called on an array.
 */
const queryText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Reads a positive integer from the query string (query values are always text).
 * A missing value gives the default; an invalid one is a 400 error.
 */
const queryPositiveInt = (value, name, defaultValue) => {
  const text = queryText(value);
  if (!text) return defaultValue;
  const number = Number(text);
  if (!Number.isInteger(number) || number < 1) {
    throw new HttpError(400, `Invalid ${name}: "${text}" must be a positive integer`);
  }
  return number;
};

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50; // the limit is capped on the server

/**
 * Reads ?page=2&limit=5 from the query string: page defaults to 1, limit to 10 (at most 50).
 * @returns {{page: number, limit: number}}
 * @throws {HttpError} 400 when one of them is not a positive integer
 */
const readPagination = (query) => ({
  page: queryPositiveInt(query.page, 'page', 1),
  limit: Math.min(MAX_LIMIT, queryPositiveInt(query.limit, 'limit', DEFAULT_LIMIT)),
});

module.exports = { parseId, parseBodyId, queryText, queryPositiveInt, readPagination };
