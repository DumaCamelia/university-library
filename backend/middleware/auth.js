/**
 * Authentication and authorization middleware.
 * authenticate: "who are you?" (401)   requireRole: "are you allowed?" (403)
 */
const { toPublicUser, verifyAccessToken, findUserById } = require('../services/authService');

/** 401 + WWW-Authenticate header (RFC 6750), in the same { success, message } shape. */
const unauthorized = (res, message, invalidToken = false) =>
  res
    .status(401)
    .set('WWW-Authenticate', `Bearer realm="library"${invalidToken ? ', error="invalid_token"' : ''}`)
    .json({ success: false, message });

/**
 * Checks the token from "Authorization: Bearer <token>".
 * Success -> req.user (CURRENT data from users.json) and req.auth (the token payload).
 * Failure -> 401.
 */
const authenticate = (req, res, next) => {
  const [scheme, token] = (req.get('Authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    return unauthorized(res, 'Authentication required');
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (error) {
    const expired = error.name === 'TokenExpiredError';
    return unauthorized(res, expired ? 'Session expired. Please log in again.' : 'Invalid token', true);
  }

  // Valid token, but does the account still exist? Deleting it blocks the token immediately
  const user = findUserById(payload.sub);
  if (!user) {
    return unauthorized(res, 'The account no longer exists', true);
  }

  req.user = toPublicUser(user); // the CURRENT role, from the file - not the one in the token
  req.auth = payload;
  next();
};

/**
 * Middleware factory: only the given roles may continue. Use it AFTER authenticate.
 * Example: requireRole('librarian') or requireRole('student', 'librarian').
 */
const requireRole =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role)
      ? next()
      : res.status(403).json({ success: false, message: 'Forbidden - insufficient permissions' });

module.exports = { authenticate, requireRole };
