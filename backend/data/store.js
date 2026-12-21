/**
 * Data layer: reading and writing the JSON files.
 * The rest of the application does not know where or how data is stored.
 *
 * DATA_DIR = directory holding the data (defaults to backend/data).
 * Tests and production can point it somewhere else.
 *
 * The functions are intentionally synchronous: no other request can run between a
 * read and the following write, so two simultaneous requests cannot overwrite each other.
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

initData();

module.exports = { readData, writeData };
