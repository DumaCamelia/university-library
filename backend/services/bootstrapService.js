/**
 * First start in production: a new volume is EMPTY, so there is no account to log in with.
 * The first librarian is created from environment variables (the platform's settings page).
 * Only a bcrypt HASH is accepted, never a clear password: generate it locally with
 *   npm run create-user -- --print-hash
 */
const { readData, writeData } = require('../data/store');

// bcrypt hash: $2a / $2b / $2y, cost 10-14, 53 characters of salt and hash
const BCRYPT_HASH = /^\$2[aby]\$1[0-4]\$[./A-Za-z0-9]{53}$/;

/**
 * Creates the first librarian when there are no users yet and the variables are set.
 * Existing accounts are never touched.
 * @param {object} [env] the environment (a parameter, so tests can pass their own)
 * @returns {object|null} the new account, or null when nothing was created
 */
const createFirstLibrarian = (env = process.env) => {
  const { LIBRARIAN_EMAIL, LIBRARIAN_PASSWORD_HASH, LIBRARIAN_NAME } = env;
  if (!LIBRARIAN_EMAIL || !LIBRARIAN_PASSWORD_HASH) return null;
  if (readData('users').length > 0) return null;

  if (!BCRYPT_HASH.test(LIBRARIAN_PASSWORD_HASH)) {
    console.error('LIBRARIAN_PASSWORD_HASH is not a valid bcrypt hash (cost 10-14) - the librarian was NOT created.');
    return null;
  }

  const now = new Date().toISOString();
  const librarian = {
    id: 1,
    email: LIBRARIAN_EMAIL.trim().toLowerCase(),
    name: LIBRARIAN_NAME || 'Librarian',
    role: 'librarian',
    passwordHash: LIBRARIAN_PASSWORD_HASH,
    createdAt: now,
    updatedAt: now,
  };
  writeData('users', [librarian]);
  console.log(`[data] the first librarian ${librarian.email} was created from the environment variables`);
  return librarian;
};

module.exports = { BCRYPT_HASH, createFirstLibrarian };
