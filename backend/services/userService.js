/**
 * Creating and updating user accounts (used by scripts/create-user.js).
 * There is no public registration: accounts are created by the library staff with the script.
 */
const bcrypt = require('bcryptjs');
const { readData, writeData } = require('../data/store');
const { BCRYPT_COST, MAX_PASSWORD_BYTES, normalizeEmail, toPublicUser } = require('./authService');
const { paginate } = require('./pagination');

const ROLES = ['student', 'librarian'];
// NIST SP 800-63B: at least 15 characters when the password is the only factor
const MIN_PASSWORD_LENGTH = 15;

/** @returns {boolean} true for something that looks like an e-mail address */
const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/**
 * Checks a new password.
 * @returns {string|null} the problem found, or null when the password is acceptable
 */
const validatePassword = (password) => {
  const length = [...password].length; // Unicode characters, not bytes
  if (length < MIN_PASSWORD_LENGTH) {
    return `The password has ${length} characters; the minimum is ${MIN_PASSWORD_LENGTH}. Use a long, easy to remember phrase.`;
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    return `The password exceeds ${MAX_PASSWORD_BYTES} bytes (the bcrypt limit). Accented letters take 2 bytes each.`;
  }
  return null;
};

/**
 * Creates the account, or updates it when the e-mail already exists
 * (new name, role and password).
 * @param {{email: string, name: string, role: string, password: string}} data already validated
 * @returns {Promise<{user: object, created: boolean}>}
 */
const saveUser = async ({ email, name, role, password }) => {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const users = readData('users');
  const now = new Date().toISOString();
  const existing = users.find((user) => user.email === normalizeEmail(email));

  let user;
  if (existing) {
    user = Object.assign(existing, { name, role, passwordHash, updatedAt: now });
  } else {
    const id = users.reduce((max, candidate) => Math.max(max, candidate.id), 0) + 1;
    user = { id, email: normalizeEmail(email), name, role, passwordHash, createdAt: now, updatedAt: now };
    users.push(user);
  }
  writeData('users', users);
  return { user, created: !existing };
};

/**
 * The student accounts (no librarians, no password hashes), one page at a time.
 * @param {{page: number, limit: number}} options
 */
const listStudents = ({ page, limit }) => {
  const students = readData('users')
    .filter((user) => user.role === 'student')
    .map(toPublicUser);
  const { items, pagination } = paginate(students, page, limit);
  return { students: items, pagination };
};

module.exports = { ROLES, MIN_PASSWORD_LENGTH, isValidEmail, validatePassword, saveUser, listStudents };
