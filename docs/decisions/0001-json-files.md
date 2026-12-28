# 0001 - Data in JSON files, not in MongoDB

**Status:** accepted · **Authors:** the team

## Context
The library has a small catalog (dozens of books), a few librarians and one server instance. The course
labs focus on Express and React; a database would add an installation, a connection string and one more
service to publish. The project requirement allows JSON files or MongoDB.

## Decision
The data lives in JSON files (`books`, `copies`, `users`, `loans`, `reservations`), read and written by the
backend with `fs`, in a folder chosen with `DATA_DIR`. Only `data/store.js` touches the files, and writes
are atomic (temporary file, then rename). In production the folder is a persistent volume.

## Alternatives considered
- **MongoDB Atlas + Mongoose** - real queries, indexes, safe concurrent writes; needs a cluster, a secret
  connection string and Mongoose models, and the course has no lab for it.
- **SQLite** - one file and transactions; a native dependency and a poorer fit with the MERN stack of the course.

## Consequences
- (+) No external service for data; the files can be read and fixed in an editor; tests are easy to isolate
  with a temporary `DATA_DIR`.
- (-) Only one server instance (each would have its own copy); no transactions: a change that touches two
  files is not atomic if the process dies between the two writes.
- Moving to MongoDB later stays small: the services call only `readData` and `writeData`.
