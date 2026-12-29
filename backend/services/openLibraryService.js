/**
 * Looks a book up in Open Library by ISBN (https://openlibrary.org/dev/docs/api/books).
 * Used by the librarian to fill in a new book without typing it. Nothing here saves data.
 *
 * The network call uses the global fetch, with a timeout. Tests replace fetch with a fake.
 */
const { HttpError } = require('../middleware/errors');
const { isValidIsbn, cleanIsbn } = require('./isbn');
const { validateBookInput } = require('./bookValidation');

const API_URL = 'https://openlibrary.org/api/books';
const COVER_HOST = 'https://covers.openlibrary.org/';
const TIMEOUT_MS = 5000;
const MAX_DOMAINS = 5;

/** The cover link, only when it points to the Open Library cover server (never an arbitrary address). */
const safeCover = (cover) => {
  const url = cover?.medium ?? cover?.large ?? cover?.small;
  return typeof url === 'string' && url.startsWith(COVER_HOST) ? url : null;
};

/** Turns an Open Library record into our book fields (cleaned and cut to our limits). */
const toBookFields = (record, isbn) => {
  const names = (list) => (Array.isArray(list) ? list.map((item) => String(item?.name ?? '').trim()).filter(Boolean) : []);
  const domains = [...new Set(names(record.subjects).map((name) => name.slice(0, 100)))].slice(0, MAX_DOMAINS);
  return {
    title: String(record.title ?? '').trim().slice(0, 200),
    authors: names(record.authors).map((name) => name.slice(0, 100)).slice(0, 10),
    isbn,
    domains,
    coverUrl: safeCover(record.cover),
  };
};

/**
 * Finds a book in Open Library.
 * @param {unknown} isbn the ISBN sent by the client
 * @returns {Promise<{title: string, authors: string[], isbn: string, domains: string[], coverUrl: string|null}>}
 * @throws {HttpError} 400 invalid ISBN; 404 Open Library does not know the book;
 *   502 Open Library did not answer or answered something unexpected
 */
const lookupIsbn = async (isbn) => {
  if (!isValidIsbn(isbn)) throw new HttpError(400, 'isbn must be a valid ISBN-10 or ISBN-13 (check digit included)');
  const clean = cleanIsbn(isbn);

  let data;
  try {
    const url = `${API_URL}?bibkeys=ISBN:${clean}&format=json&jscmd=data`;
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Open Library answered ${response.status}`);
    data = await response.json();
  } catch (error) {
    throw new HttpError(502, `Open Library is not available right now (${error.message})`);
  }

  const record = data && typeof data === 'object' ? Object.values(data)[0] : undefined;
  if (!record) throw new HttpError(404, `Open Library has no book with ISBN ${clean}`);
  if (typeof record !== 'object' || !record.title) throw new HttpError(502, 'Open Library sent an unexpected answer');
  return toBookFields(record, clean);
};

/**
 * The fields of a new book from Open Library, checked with the same rules as a hand-typed book.
 * @param {unknown} isbn
 * @param {unknown} [domains] optional domains chosen by the librarian; used when Open Library has no subjects
 * @returns {Promise<object>} title, authors, isbn, domains and coverUrl
 * @throws {HttpError} as lookupIsbn, plus 400 when the book has no author or no domain to use
 */
const prepareImport = async (isbn, domains) => {
  const found = await lookupIsbn(isbn);
  const chosen = domains === undefined ? found.domains : domains;
  const { errors, value } = validateBookInput({ title: found.title, authors: found.authors, isbn: found.isbn, domains: chosen });
  if (errors.length > 0) {
    throw new HttpError(400, `The book found in Open Library is incomplete: ${errors.join('; ')}. Add the missing fields by hand.`);
  }
  return { ...value, coverUrl: found.coverUrl };
};

module.exports = { lookupIsbn, prepareImport };
