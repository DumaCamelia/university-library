/**
 * Validation of the data sent to create or update a book.
 * Pure function: no file access, no Express.
 */
const { isValidIsbn, cleanIsbn } = require('./isbn');

const MAX_TITLE_LENGTH = 200;
const MAX_NAME_LENGTH = 100; // one author or one domain
const MAX_LIST_ITEMS = 10;

/** A text that is not empty after trimming and not longer than the limit. */
const isText = (value, maxLength) =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength;

/** A non-empty list of texts (authors, domains). */
const isTextList = (value, maxItems, maxLength) =>
  Array.isArray(value) && value.length > 0 && value.length <= maxItems && value.every((item) => isText(item, maxLength));

/**
 * Checks the book data from a request body.
 * Only the known fields are kept (title, authors, isbn, domains): an "id" or any other
 * field sent by the client is ignored, so it cannot overwrite anything.
 *
 * @param {unknown} body the parsed JSON body
 * @param {{partial?: boolean}} options partial = true for an update: every field is optional,
 *   but at least one must be present
 * @returns {{errors: string[], value: object}} value = the cleaned fields; errors is empty when valid
 */
const validateBookInput = (body, { partial = false } = {}) => {
  const errors = [];
  const value = {};

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { errors: ['The request body must be a JSON object'], value };
  }

  const check = (field, isPresent, isValid, message, clean) => {
    if (!isPresent) {
      if (!partial) errors.push(`${field} is required`);
      return;
    }
    if (isValid) value[field] = clean();
    else errors.push(message);
  };

  const has = (field) => body[field] !== undefined;

  check('title', has('title'), isText(body.title, MAX_TITLE_LENGTH),
    `title must be a text of 1-${MAX_TITLE_LENGTH} characters`, () => body.title.trim());
  check('authors', has('authors'), isTextList(body.authors, MAX_LIST_ITEMS, MAX_NAME_LENGTH),
    `authors must be a list of 1-${MAX_LIST_ITEMS} names (up to ${MAX_NAME_LENGTH} characters each)`,
    () => body.authors.map((name) => name.trim()));
  check('isbn', has('isbn'), isValidIsbn(body.isbn),
    'isbn must be a valid ISBN-10 or ISBN-13 (check digit included)', () => cleanIsbn(body.isbn));
  check('domains', has('domains'), isTextList(body.domains, MAX_LIST_ITEMS, MAX_NAME_LENGTH),
    `domains must be a list of 1-${MAX_LIST_ITEMS} names (up to ${MAX_NAME_LENGTH} characters each)`,
    () => body.domains.map((name) => name.trim()));

  if (partial && errors.length === 0 && Object.keys(value).length === 0) {
    errors.push('Send at least one field to update: title, authors, isbn or domains');
  }
  return { errors, value };
};

module.exports = { validateBookInput };
