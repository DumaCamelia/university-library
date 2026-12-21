/**
 * Authentication logic: password check and JWT creation (the "service" layer).
 * It knows nothing about Express: the route passes plain values and gets plain values back.
 */
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { readData } = require('../data/store');

// bcrypt cost factor: 2^12 rounds (about 0.3 s per hash). OWASP recommends at least 10.
const BCRYPT_COST = 12;
// bcrypt only uses the first 72 bytes of a password
const MAX_PASSWORD_BYTES = 72;

// Issuer and audience are checked every time a token is verified
const JWT_ISSUER = 'university-library-api';
const JWT_AUDIENCE = 'university-library';

// A fake hash, computed ONCE at startup. It is compared when the e-mail does not exist,
// so the response takes the same time for existing and non-existing accounts.
const DUMMY_HASH = bcrypt.hashSync('password-for-accounts-that-do-not-exist', BCRYPT_COST);

/**
 * The signing key comes ONLY from the environment (.env), with no default value.
 * @returns {string}
 * @throws {Error} when JWT_SECRET is missing or shorter than 32 characters
 */
const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET is missing from .env or has fewer than 32 characters');
  }
  return secret;
};

/** Token lifetime, in a format jsonwebtoken understands ('15m', '1h', ...). */
const getJwtExpiresIn = () => process.env.JWT_EXPIRES_IN || '15m';

/** Lower-case e-mail without surrounding spaces, so "Ana@Mail.com " equals "ana@mail.com". */
const normalizeEmail = (email) => email.trim().toLowerCase();

/** The user data that may reach the client - NEVER passwordHash. */
const toPublicUser = ({ id, name, email, role }) => ({ id, name, email, role });

/**
 * Creates the access token: only the user id (sub) and the role, with a short lifetime.
 * The JWT payload can be read by anyone (Base64url), so nothing sensitive goes in it.
 * @returns {{token: string, expiresAt: string}}
 */
const signAccessToken = (user) => {
  const token = jwt.sign({ sub: String(user.id), role: user.role }, getJwtSecret(), {
    algorithm: 'HS256',
    expiresIn: getJwtExpiresIn(),
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
  const { exp } = jwt.decode(token); // exp = Unix seconds; decode does not verify, the token is ours
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
};

/**
 * Verifies a token: signature, algorithm, issuer, audience and expiry.
 * @param {string} token
 * @returns {object} the payload ({ sub, role, iat, exp, ... })
 * @throws {Error} jsonwebtoken errors; TokenExpiredError means the token has expired
 */
const verifyAccessToken = (token) =>
  jwt.verify(token, getJwtSecret(), {
    algorithms: ['HS256'], // allow-list: a token with "alg": "none" or another algorithm is rejected
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });

/** Finds a user by id (the token carries the id as a string). Undefined if there is none. */
const findUserById = (id) => readData('users').find((user) => String(user.id) === String(id));

/**
 * Checks the e-mail and the password.
 * A hash is ALWAYS compared (the dummy one for an unknown e-mail), to keep the timing equal.
 * @returns {Promise<object|null>} the user, or null when the credentials are wrong
 */
const verifyCredentials = async (email, password) => {
  const user = readData('users').find((candidate) => candidate.email === normalizeEmail(email));
  const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  return user && passwordOk ? user : null;
};

module.exports = {
  BCRYPT_COST,
  MAX_PASSWORD_BYTES,
  getJwtSecret,
  normalizeEmail,
  toPublicUser,
  signAccessToken,
  verifyAccessToken,
  findUserById,
  verifyCredentials,
};
