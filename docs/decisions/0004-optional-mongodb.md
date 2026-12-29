# 0004 - MongoDB as an optional storage, behind the same data layer

**Status:** accepted · **Authors:** the team · **Changes:** [0001](0001-json-files.md) (JSON stays the default)

## Context
JSON files (ADR 0001) allow only one server instance and have no transactions. The MERN stack of the course
uses MongoDB, and a real database is the natural next step. All the code reads and writes through two
synchronous functions, `readData(name)` and `writeData(name, items)`; the services rely on that (no request can
run between a read and the following write).

## Decision
When `MONGODB_URI` is set, `server.js` connects with Mongoose and `data/store.js` switches to a second mode:
every collection is loaded into memory at startup, `readData` reads the memory (a copy), and `writeData` updates
the memory at once and saves only the changed items to MongoDB in the background, one write after the other.
Without `MONGODB_URI` nothing changes: the JSON files are used. The documents keep a numeric `id`, so the data
has the same shape in both modes, and `npm run migrate-to-mongo` copies existing JSON data into the database.

## Alternatives considered
- **Rewrite every service with async Mongoose queries** - the "textbook" solution, with real queries and
  indexes; it touches every service and test, and gives up the guarantee that a read-modify-write cannot be interrupted.
- **Only JSON** - simplest, but one instance and no database.

## Consequences
- (+) The API, the services and the tests are unchanged; the data survives restarts and redeploys without a volume.
- (-) The whole data set lives in memory (fine for a university library, not for millions of loans).
- (-) A write reaches the database a moment after the answer is sent; if the process is killed in that moment
  the last change is lost (a normal shutdown waits for it). With two server instances the memories would not
  see each other's writes: this mode is for ONE instance.
- (-) The Mongoose adapter was tested against a fake `mongoose`; run it once against a real MongoDB (Atlas) before relying on it.
