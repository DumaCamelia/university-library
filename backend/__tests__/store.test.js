import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { dataDir, cleanup } = createTestApp(); // sets DATA_DIR before the data layer is loaded
const { readData, writeData } = require('../data/store.js');
afterAll(cleanup);

describe('JSON data layer', () => {
  it('copies the initial data into an empty DATA_DIR', () => {
    expect(existsSync(join(dataDir, 'books.json'))).toBe(true);
    expect(readData('books').length).toBeGreaterThan(0);
    expect(readData('copies')[0]).toHaveProperty('status', 'available');
  });

  it('a collection without a file is an empty list', () => {
    expect(readData('loans')).toEqual([]);
  });

  it('saves and rereads data, leaving no temp files behind', () => {
    writeData('loans', [{ id: 1 }]);
    expect(readData('loans')).toEqual([{ id: 1 }]);
    expect(readdirSync(dataDir).some((f) => f.endsWith('.tmp'))).toBe(false);
  });
});
