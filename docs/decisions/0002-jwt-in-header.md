# 0002 - JWT sent in the Authorization header

**Status:** accepted · **Authors:** the team

## Context
The API has two roles, student and librarian. The frontend is a separate application (another origin), and
the API must also be easy to try with `curl` and `api.http`.

## Decision
`POST /api/auth/login` checks the password with bcrypt and returns a signed JWT (HS256, 15 minutes, issuer
and audience checked). The client sends it as `Authorization: Bearer <token>`. The `authenticate` middleware
verifies it and loads the CURRENT account from `users.json`; `requireRole` then checks the role. The token
carries only the user id and the role, and the role used for decisions is the one in the file. Login attempts
are limited to 5 failures per 15 minutes per IP, and every login failure gives the same message.

## Alternatives considered
- **Server sessions with a cookie** - the browser handles the cookie, but it needs a session store and CSRF
  protection, and is awkward across two origins.
- **An HttpOnly cookie holding the JWT** - safer against script theft, but needs CORS credentials and CSRF
  protection; kept as the production improvement.

## Consequences
- (+) Stateless server; the same token works from the browser, `curl` and tests.
- (-) If the frontend keeps the token in `localStorage`, a script injected in the page could read it; the short
  lifetime limits the damage. There is no refresh token: after 15 minutes the user logs in again.
- Deleting an account or changing its role takes effect on the next request, because the file is read every time.
