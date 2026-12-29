/**
 * Data layer: reading and writing the JSON files.
 * The rest of the application does not know where or how data is stored.
 *
 * DATA_DIR = directory holding the data (defaults to backend/data).
 * Tests and production can point it somewhere else.
 *
 * The functions are intentionally synchronous: no other request can run between a
 * read and the following write, so two simultaneous requests cannot overwrite each other.
 *
 * Two storage modes, same functions:
 * - JSON files (default).
 * - MongoDB, when MONGODB_URI is set: useAdapter() loads every collection into memory once, at
 *   startup; readData() then reads the memory and writeData() updates the memory at once and saves
 *   the difference to MongoDB in the background, one write after the other (see flush()).
 *   The services and routes do not know which mode is used.
 */
const fs = require('fs');
const path = require('path');

const SEED_DIR = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : SEED_DIR;

// Collections that ship with initial data in Git; the others start empty
const SEEDED = ['books', 'copies'];

const fileFor = (name) => path.join(DATA_DIR, `${name}.json`);

/** A new DATA_DIR is empty: copy the initial data without overwriting existing files. */
const initData = () => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  SEEDED.forEach((name) => {
    if (!fs.existsSync(fileFor(name))) {
      fs.copyFileSync(path.join(SEED_DIR, `${name}.json`), fileFor(name));
    }
  });
};

/**
 * Reads a collection, for example readData('books').
 * @param {string} name
 * @returns {Array} the items (empty if the file does not exist yet)
 */
const readData = (name) => {
  if (!fs.existsSync(fileFor(name))) return [];
  return JSON.parse(fs.readFileSync(fileFor(name), 'utf8'))[name];
};

/**
 * Saves a collection. Atomic write: temp file first, then rename(), so a process
 * killed mid-write cannot leave a corrupted JSON file behind.
 * @param {string} name
 * @param {Array} items
 */
const writeData = (name, items) => {
  const tmpFile = `${fileFor(name)}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify({ [name]: items }, null, 2));
  fs.renameSync(tmpFile, fileFor(name));
};

// ---- MongoDB mode -------------------------------------------------------------------------

let adapter = null; // when set, the data lives in `cache` and is saved through the adapter
const cache = new Map(); // collection name -> array of items
let saveQueue = Promise.resolve(); // saves run one after the other, in the order of the writes
let saveError = null;

const ADAPTER_COLLECTIONS = ['users', 'books', 'copies', 'loans', 'reservations'];

/**
 * Switches to a storage adapter (MongoDB) and loads every collection into memory.
 * The books and copies that ship with the project are saved the first time (empty database).
 * Call it once, BEFORE the application is loaded.
 * @param {{load: Function, save: Function}} newAdapter
 */
const useAdapter = async (newAdapter) => {
  const loaded = new Map();
  for (const name of ADAPTER_COLLECTIONS) {
    let items = await newAdapter.load(name);
    if (items.length === 0 && SEEDED.includes(name)) {
      items = JSON.parse(fs.readFileSync(path.join(SEED_DIR, `${name}.json`), 'utf8'))[name];
      await newAdapter.save(name, { upserts: items, deletedIds: [] });
    }
    loaded.set(name, items);
  }
  cache.clear();
  loaded.forEach((items, name) => cache.set(name, items));
  adapter = newAdapter;
};

/** What changed between two versions of a collection: items to insert or replace, ids to delete. */
const diffCollection = (before, after) => {
  const beforeById = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  const afterIds = new Set(after.map((item) => item.id));
  return {
    upserts: after.filter((item) => beforeById.get(item.id) !== JSON.stringify(item)),
    deletedIds: before.filter((item) => !afterIds.has(item.id)).map((item) => item.id),
  };
};

/** Waits until every write so far reached the database; throws if one of them failed. */
const flush = async () => {
  await saveQueue;
  if (saveError) {
    const error = saveError;
    saveError = null;
    throw error;
  }
};

const readFromCache = (name) => {
  if (!cache.has(name)) throw new Error(`Unknown collection: ${name}`);
  return structuredClone(cache.get(name)); // a copy: changing it does not change the data until writeData
};

const writeToCache = (name, items) => {
  const changes = diffCollection(readFromCache(name), items);
  cache.set(name, structuredClone(items));
  if (changes.upserts.length === 0 && changes.deletedIds.length === 0) return;
  saveQueue = saveQueue
    .then(() => adapter.save(name, changes))
    .catch((error) => {
      saveError = error;
      console.error(`Saving "${name}" to the database failed:`, error.message);
    });
};

// In JSON mode these are the real functions; in MongoDB mode they use the memory
const readDataJson = readData;
const writeDataJson = writeData;
const dispatchRead = (name) => (adapter ? readFromCache(name) : readDataJson(name));
const dispatchWrite = (name, items) => (adapter ? writeToCache(name, items) : writeDataJson(name, items));

initData();

module.exports = { readData: dispatchRead, writeData: dispatchWrite, useAdapter, flush, diffCollection };
