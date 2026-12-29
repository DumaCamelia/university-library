# University Library - Loan Management

Project 15 for the "Web Systems Development" course (MERN stack): an application that manages the
book loans of a university library. This repository holds the **backend**: a REST API built with
Express 5, with the data stored in JSON files (or, optionally, in MongoDB).

> **Public links** (fill in after publishing)
> - API: `https://<backend>.up.railway.app` (health check: `/api/health`)
> - Frontend: `https://<frontend>.vercel.app`
> - Repository: `https://github.com/<account>/university-library`

## What it does

| Role | What they can do |
|---|---|
| visitor | search the catalog by title, author, ISBN and domain, and see the available copies of each book |
| student | log in, reserve a book, cancel a reservation, see their active loans, due dates, penalties, reservations and loan history, get book recommendations based on what they borrowed |
| librarian | add and edit books and copies, register loans, returns and extensions, see the overdue loans and their penalties, see all reservations and students, import a book from Open Library by ISBN, see statistics (most borrowed books, loans per month, delay rate) |

Rules enforced by the server: at most 5 active loans per student, a copy that is already on loan
cannot be lent again (409), a loan lasts 14 days, one extension of 7 days is allowed only if nobody
else reserved the book, the late penalty is 0.50 RON per day (a pure function covered by unit tests),
and the ISBN check digit (ISBN-10 / ISBN-13) is validated when a book is added.

Extras: reservations wait in a queue (first created, first served) and a copy is held for 48 hours; students
get a reminder e-mail 2 days before a due date (when an SMTP server is configured); the data can live in
MongoDB (`MONGODB_URI`) instead of the JSON files.

## Quick start

Requires Node.js 22.12 or newer.

```bash
cd backend
npm install
cp .env.example .env     # on Windows PowerShell: copy .env.example .env
```

Open `.env` and set `JWT_SECRET` (at least 32 characters; the server refuses to start without it):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Create the first accounts (the password is typed twice and is not shown):

```bash
npm run create-user -- librarian librarian@university.edu "Head Librarian"
npm run create-user -- student student@university.edu "Ana Student"
```

Start the server:

```bash
npm run dev              # http://localhost:3000/api/health
```

Try the API with the requests in `backend/api.http` (VS Code "REST Client" extension).

## Tests

```bash
cd backend
npm run test:run         # all API and unit tests (Vitest + Supertest)
```

The tests use a temporary data folder, so they never touch the real files in `backend/data`.

## Documentation

- [Technical documentation](docs/DOCUMENTATION.md): architecture, data model, every endpoint with its
  status codes, installation, environment variables, testing, deployment, known limits.
- [Architecture decisions](docs/decisions/): why JSON files, why JWT in a header, why pure functions for the rules, why MongoDB is optional.

## Team

- `<Name Surname>` - `<what they worked on>`
- `<Name Surname>` - `<what they worked on>`
