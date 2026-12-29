# University Library - technical documentation

> Version: backend only · API: `https://<backend>.up.railway.app` · Repository: `https://github.com/<account>/university-library`

## 1. Overview

A REST API for the loans of a university library. Students search the catalog, reserve books and see
their loans; librarians manage books and copies, register loans, returns and extensions, and follow the
overdue loans and their penalties. It is a course project for "Web Systems Development".

| Role | What they can do |
|---|---|
| visitor | search the catalog, see the available copies of each book |
| student | log in; reserve and cancel a reservation; see own active loans, due dates, penalties, reservations and loan history |
| librarian | add and edit books; add copies and change their status; register loans, returns and extensions; see overdue loans, all loans, reservations and students |

Data is kept in JSON files or, optionally, in MongoDB. Accounts are not created through the API: they are created with a script (see section 6).

## 2. Architecture

```mermaid
flowchart LR
    C["Client<br/>(frontend or api.http)"] -- "HTTPS + JSON<br/>Authorization: Bearer token" --> R["Express 5 API<br/>app.js"]
    R --> M["middleware<br/>authenticate, requireRole,<br/>errors"]
    M --> RT["routes/<br/>books, auth, me,<br/>reservations, librarian"]
    RT --> S["services/<br/>business rules"]
    S --> D[("data/store.js<br/>JSON files in DATA_DIR<br/>or MongoDB")]
```

| Layer | Folder | Responsibility |
|---|---|---|
| App | `app.js`, `server.js` | middleware order, mounting; `server.js` only starts listening (so tests can import `app.js`) |
| Middleware | `middleware/` | token check (`authenticate`), role check (`requireRole`), id parsing, central error handling |
| Routes | `routes/` | read the request, validate the types, call a service, build the response |
| Services | `services/` | the rules: loans, penalties, reservations, ISBN, passwords. No Express inside, so they are tested alone |
| Data | `data/store.js` | the only code that reads and writes the data: JSON files (atomic writes), or MongoDB when `MONGODB_URI` is set (`data/mongoAdapter.js`) |

**Security:** helmet, CORS limited to the frontend origins, JSON body limited to 100 kB, passwords with
bcrypt (cost 12), JWT (HS256, 15 minutes, issuer and audience checked), login attempts limited to
5 failures per 15 minutes per IP, the user's role is read from the file on every request (not from the
token), the id of the student always comes from the token.

### Authentication flow

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant A as Express API
    participant F as users.json
    U->>A: POST /api/auth/login { email, password }
    A->>F: find the user by e-mail
    A->>A: bcrypt.compare (always, a dummy hash for an unknown e-mail)
    A-->>U: 200 { token, expiresAt, user }
    U->>A: GET /api/me/loans (Authorization: Bearer token)
    A->>A: verify signature, expiry, issuer, audience
    A->>F: the account still exists? current role?
    A-->>U: 200 (or 401 / 403)
```

## 3. Data model

```mermaid
erDiagram
    USER ||--o{ LOAN : "borrows"
    USER ||--o{ RESERVATION : "makes"
    BOOK ||--|{ COPY : "has"
    BOOK ||--o{ RESERVATION : "is reserved"
    COPY ||--o{ LOAN : "is lent"
    COPY |o--o| RESERVATION : "is held for"
    USER {
        int id PK
        string name
        string email UK
        string passwordHash "bcrypt"
        string role "student | librarian"
    }
    BOOK {
        int id PK
        string title
        string[] authors
        string isbn UK "digits only"
        string[] domains
        string coverUrl "only for imported books"
    }
    COPY {
        int id PK
        int bookId FK
        string code UK "LIB-0001-01"
        string status "available | borrowed | reserved | lost"
    }
    LOAN {
        int id PK
        int userId FK
        int copyId FK
        string loanedAt "ISO date"
        string dueDate "ISO date"
        string returnedAt "null while on loan"
        bool extended
        string reminderSentAt "set when the reminder e-mail was sent"
        float penalty "RON, saved at return"
    }
    RESERVATION {
        int id PK
        int userId FK
        int bookId FK
        int copyId FK "null while pending"
        string status "pending | reserved | cancelled | fulfilled | expired"
        string createdAt
        string expiresAt "end of the 48 h hold, null while pending"
    }
```

Files: `books.json` and `copies.json` ship with initial data in `backend/data/` (in Git);
`users.json`, `loans.json` and `reservations.json` are created at run time and are not in Git.
Every file is `{ "<name>": [ ... ] }`. A different folder is chosen with `DATA_DIR`; on the first start
the initial books and copies are copied there.

### Business rules

- A student has at most **5 active loans**; a loan that is late and not returned still counts as active.
- A copy that is not `available` cannot be lent: **409**.
- A loan lasts **14 days**. One extension of **7 days** is allowed, and only if no other student has an
  active reservation (pending or reserved) for the same book: otherwise **409**.
- The penalty is **0.50 RON for each started day of delay**, calculated by the pure function
  `computePenalty` (`services/loanRules.js`) and saved when the book is returned.
- **Reminders:** once a day (node-cron, started by `server.js`) every student with a loan due in 2 days or
  less gets one e-mail (Nodemailer). The loan keeps `reminderSentAt`, so the same reminder is never sent
  twice; an extension clears it. A failed e-mail is tried again on the next run.
- A reservation takes a free copy if there is one (status `reserved`, the copy becomes `reserved`);
  otherwise it waits in the queue (`pending`). A reserved copy is lent to that student by sending
  `reservationId` to `POST /api/librarian/loans`.
- **Queue and 48 hours:** a copy is held for a student for 48 hours (`expiresAt`). When a copy becomes
  free (a return, a cancelled or expired reservation, a new copy, a lost copy found again) it goes to the
  first waiting student, by creation time, and that student is notified (a log line and the
  `reservation-ready` event). After 48 hours without a loan the reservation becomes `expired` and the copy
  goes to the next student. Expiry is checked at the start of every operation that touches loans or
  reservations, so no timer is needed.
- The ISBN check digit (ISBN-10 or ISBN-13) is validated when a book is added or changed; a duplicate
  ISBN is **409**. The ISBN is stored with digits only.
- A librarian can set a copy only to `available` or `lost`; `borrowed` and `reserved` are set by loans
  and reservations. A borrowed or reserved copy cannot be changed by hand: **409**.

## 4. API

Base path `/api`. Every response is `{ "success": true, ... }` or `{ "success": false, "message": "..." }`.
Protected routes need `Authorization: Bearer <token>`: **401** without a valid token, **403** with the wrong role.
Lists accept `page` (default 1) and `limit` (default 10, at most 50) and answer with
`pagination: { page, limit, total, pages }`.

### Public

| Method | Path | Body / query | Status codes |
|---|---|---|---|
| GET | `/api/health` | - | 200; 503 if the catalog is missing |
| GET | `/api/books` | `title`, `author`, `isbn`, `domain`, `page`, `limit` | 200 `{ books, pagination, filters }` (each book has `totalCopies` and `availableCopies`); 400 invalid page or limit |
| GET | `/api/books/:id` | - | 200 `{ book }`; 400 invalid id; 404 |
| POST | `/api/auth/login` | `{ email, password }` | 200 `{ token, expiresAt, user }`; 400; 401 one message for every failure; 429 after 5 failures in 15 minutes |

### Any logged-in user

| Method | Path | Body | Status codes |
|---|---|---|---|
| GET | `/api/auth/me` | - | 200 `{ user }`; 401 |

### Student

| Method | Path | Body / query | Status codes |
|---|---|---|---|
| GET | `/api/me/loans` | `status` (`active`, `returned`), `page`, `limit` | 200 (active loans show `daysOverdue` and `accruedPenalty`); 400; 401; 403 |
| GET | `/api/me/reservations` | `status`, `page`, `limit` | 200; 400; 401; 403 |
| GET | `/api/me/recommendations` | `limit` (default 5, at most 20) | 200 `{ basedOn, recommendations }` (books of the same domains as the ones borrowed, with `score` and `matchedDomains`; empty for a student without loans); 400; 401; 403 |
| POST | `/api/reservations` | `{ bookId }` | 201 `{ reservation }` (`reserved` or `pending`); 400; 404 no such book; 409 already reserved or already on loan |
| DELETE | `/api/reservations/:id` | - | 204; 400; 403 not the owner; 404; 409 not active (cancelled, fulfilled or expired) |

### Librarian

| Method | Path | Body / query | Status codes |
|---|---|---|---|
| POST | `/api/librarian/books` | `{ title, authors[], isbn, domains[] }` | 201; 400 (invalid ISBN check digit included); 409 duplicate ISBN |
| PATCH | `/api/librarian/books/:id` | any of the book fields | 200; 400; 404; 409 |
| GET | `/api/librarian/books/lookup` | `isbn` | 200 `{ book: { title, authors, isbn, domains, coverUrl } }` from Open Library, nothing is saved; 400 invalid ISBN; 404 unknown to Open Library; 502 Open Library not available |
| POST | `/api/librarian/books/import` | `{ isbn, domains? }` | 201 (book with `coverUrl`); 400 invalid ISBN or incomplete book (no author, or no domain: send `domains`); 404; 409 duplicate ISBN; 502 |
| POST | `/api/librarian/books/:id/copies` | optional `{ code }` | 201 (code generated if missing); 400; 404; 409 duplicate code |
| PATCH | `/api/librarian/copies/:id` | `{ status: "available" \| "lost" }` | 200; 400; 404; 409 borrowed or reserved |
| GET | `/api/librarian/copies` | `status`, `bookId`, `page`, `limit` | 200; 400 |
| GET | `/api/librarian/students` | `page`, `limit` | 200 |
| GET | `/api/librarian/reservations` | `status`, `bookId`, `page`, `limit` | 200; 400 |
| POST | `/api/librarian/loans` | `{ userId, copyId }` or `{ reservationId }` | 201; 400; 404; 409 copy not available, reservation holds no copy, or 5 active loans |
| PATCH | `/api/librarian/loans/:id/return` | - | 200 (penalty saved, copy `available`); 400; 404; 409 already returned |
| PATCH | `/api/librarian/loans/:id/extend` | - | 200 (due date + 7 days); 400; 404; 409 already returned, already extended, or reserved by another student |
| GET | `/api/librarian/loans` | `status`, `userId`, `page`, `limit` | 200; 400 |
| GET | `/api/librarian/stats` | `top` (default 5, at most 20), `months` (default 12, at most 36) | 200 `{ mostBorrowedBooks, loansPerMonth, delay: { totalLoans, lateLoans, rate } }`; 400 |
| POST | `/api/librarian/reminders/run` | - | 200 `{ enabled, sent, failed }` (sends the due-date reminders now; `enabled: false` without SMTP) |
| GET | `/api/librarian/loans/overdue` | `page`, `limit` | 200 `{ loans, pagination, totalAccruedPenalty }`; 400 |

### Common errors

| Code | When |
|---|---|
| 400 | invalid JSON in the body, or invalid input |
| 404 | unknown route: `{ "message": "Route GET /api/x does not exist" }` |
| 413 | body bigger than 100 kB |
| 500 | unexpected error - no internal details in the answer |

The status codes above were checked against a running server; the tests in `backend/__tests__/`
cover them too.

## 5. Frontend routes

Not part of this repository: only the backend is built here.

## 6. Installation

Requires Node.js 22.12 or newer.

```bash
cd backend
npm install
cp .env.example .env        # Windows PowerShell: copy .env.example .env
```

Set `JWT_SECRET` in `.env` (at least 32 characters):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Create accounts (password of at least 15 characters, typed twice, not shown; running it again for the
same e-mail updates the account):

```bash
npm run create-user -- librarian librarian@university.edu "Head Librarian"
npm run create-user -- student student@university.edu "Ana Student"
```

Start: `npm run dev` (reloads on changes) or `npm start`. Check `http://localhost:3000/api/health`.

## 7. Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `NODE_ENV` | no | `development`, `production` (log format) or `test` |
| `PORT` | no | port, default 3000 |
| `CORS_ORIGIN` | no | allowed frontend origins, separated by commas; default `http://localhost:5173` |
| `DATA_DIR` | no | folder with the JSON files; default `backend/data` |
| `JWT_SECRET` | **yes** | signing key, at least 32 characters; the server does not start without it |
| `JWT_EXPIRES_IN` | no | token lifetime, default `15m` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | no | SMTP server for the reminder e-mails; without `SMTP_HOST` no e-mail is sent |
| `REMINDER_CRON` | no | when the daily reminder job runs (cron expression, server time); default `0 8 * * *` |
| `MONGODB_URI` | no | when set, the data lives in MongoDB instead of the JSON files (see [0004](decisions/0004-optional-mongodb.md)); `npm run migrate-to-mongo` copies the JSON data once |
| `TRUST_PROXY` | production | number of proxies in front of the server (1 on Railway or Render) |
| `LIBRARIAN_EMAIL`, `LIBRARIAN_PASSWORD_HASH`, `LIBRARIAN_NAME` | production, first start | the first librarian, created only when there are no accounts; the hash comes from `npm run create-user -- --print-hash` |

## 8. Testing

```bash
cd backend
npm run test:run
```

Vitest and Supertest. Each test file runs in its own process with a temporary `DATA_DIR`, so the real
data is never touched. The rules (ISBN, due date, penalty, pagination, validation) are pure functions with
unit tests; the endpoints are tested through the real Express app. GitHub Actions runs the tests on every
push and pull request (`.github/workflows/ci.yml`).

## 9. Deployment

Railway (or Render), backend only:

1. New project from the GitHub repository; set the **root directory** to `backend`.
2. Add a **volume** mounted at `/data` and set `DATA_DIR=/data` (not over `backend/data`: that would hide the initial books).
3. Variables: `NODE_ENV=production`, `JWT_SECRET`, `TRUST_PROXY=1`, `CORS_ORIGIN` (the frontend address),
   `LIBRARIAN_EMAIL`, `LIBRARIAN_PASSWORD_HASH` (see section 7).
4. Start command `npm start`; health check path `/api/health`.
5. Open `https://<backend>.up.railway.app/api/health`, then log in as the librarian.

Student accounts are not created through the API; create them with `npm run create-user` against the
same `DATA_DIR` (for example from a shell in the deployed service).

## 10. Decisions

- [0001 - Data in JSON files](decisions/0001-json-files.md)
- [0002 - JWT in the Authorization header](decisions/0002-jwt-in-header.md)
- [0003 - Business rules as pure functions](decisions/0003-pure-functions-for-rules.md)
- [0004 - MongoDB as an optional storage](decisions/0004-optional-mongodb.md)

## 11. Known limits

- The JSON mode and the MongoDB mode (which keeps the data in memory and writes changes in the background) both support only one server instance.
- JSON files support only one server instance and have no transactions; the synchronous reads and writes
  make two simultaneous requests safe inside one process.
- A change that touches several files (for example a loan changes `loans.json` and `copies.json`) is not atomic if the process dies between the writes.
- The notification of a student whose reservation is ready is a log line (and an in-process event); the student sees the change in `GET /api/me/reservations`.
- There is no account creation, password change or account deletion through the API.
- The token lives 15 minutes and there is no refresh token: the client logs in again.
