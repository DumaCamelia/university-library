/**
 * Authentication routes, mounted under /api/auth (the "route" layer).
 */
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { HttpError } = require('../middleware/errors');
const { authenticate } = require('../middleware/auth');
const {
  MAX_PASSWORD_BYTES,
  toPublicUser,
  signAccessToken,
  verifyCredentials,
} = require('../services/authService');

const router = express.Router();

/**
 * Limits the login attempts: 5 failures / 15 minutes / IP.
 * skipSuccessfulRequests: successful logins are not counted.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8', // RateLimit and RateLimit-Policy headers
  legacyHeaders: false, // no old X-RateLimit-* headers
  message: { success: false, message: 'Too many login attempts. Try again in 15 minutes.' },
});

/**
 * POST /api/auth/login - public route, with limited attempts.
 * Body: { email, password } -> { success, token, expiresAt, user }
 * 400 invalid input, 401 wrong credentials, 429 too many attempts.
 */
router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = req.body ?? {};

  // Types are checked first: { "email": { "$ne": null } } or a number goes no further
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    throw new HttpError(400, 'Email and password are required');
  }
  // A longer password cannot be the right one, because bcrypt ignores everything after 72 bytes
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new HttpError(400, 'The password is longer than the maximum accepted length');
  }

  const user = await verifyCredentials(email, password);
  // One single message for every failure: unknown account or wrong password
  if (!user) {
    console.warn(`[auth] login failed - IP ${req.ip}`); // no e-mail and no password in the log
    throw new HttpError(401, 'Incorrect email or password');
  }

  const { token, expiresAt } = signAccessToken(user);
  console.info(`[auth] login succeeded - user ${user.id}`);
  res.json({ success: true, token, expiresAt, user: toPublicUser(user) });
});

/**
 * GET /api/auth/me - the authenticated user (Authorization: Bearer <token>).
 * 401 without a valid token.
 */
router.get('/me', authenticate, (req, res) => {
  res.json({ success: true, user: req.user });
});

module.exports = router;
