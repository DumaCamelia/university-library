/**
 * ISBN validation (ISBN-10 and ISBN-13), with the check digit verified.
 * Pure functions: they read no file and know nothing about Express.
 */

/**
 * Removes the hyphens and spaces, and upper-cases a final "x".
 * Only digits (and an X as the last character of an ISBN-10) can remain.
 * @param {string} isbn
 * @returns {string}
 */
const cleanIsbn = (isbn) => isbn.replace(/[-\s]/g, '').toUpperCase();

/**
 * ISBN-10: 9 digits + a check digit (0-9 or X, which stands for 10).
 * The digits are multiplied by 10, 9, ..., 1 and the sum must be divisible by 11.
 * @param {string} isbn already cleaned (see cleanIsbn)
 */
const isValidIsbn10 = (isbn) => {
  if (!/^\d{9}[\dX]$/.test(isbn)) return false;
  const sum = [...isbn].reduce((total, char, index) => {
    const value = char === 'X' ? 10 : Number(char);
    return total + value * (10 - index);
  }, 0);
  return sum % 11 === 0;
};

/**
 * ISBN-13: 13 digits. The digits are multiplied alternately by 1 and 3
 * and the sum (check digit included) must be divisible by 10.
 * @param {string} isbn already cleaned (see cleanIsbn)
 */
const isValidIsbn13 = (isbn) => {
  if (!/^\d{13}$/.test(isbn)) return false;
  const sum = [...isbn].reduce((total, char, index) => total + Number(char) * (index % 2 === 0 ? 1 : 3), 0);
  return sum % 10 === 0;
};

/**
 * Is this text a valid ISBN-10 or ISBN-13? Hyphens and spaces are allowed.
 * Anything that is not a string is simply invalid.
 * @param {unknown} isbn
 * @returns {boolean}
 */
const isValidIsbn = (isbn) => {
  if (typeof isbn !== 'string') return false;
  const cleaned = cleanIsbn(isbn);
  return isValidIsbn10(cleaned) || isValidIsbn13(cleaned);
};

module.exports = { cleanIsbn, isValidIsbn10, isValidIsbn13, isValidIsbn };
