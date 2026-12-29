import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

// The tests use a FAKE database that behaves like the Mongo adapter (no real MongoDB is needed).
const dataDir = mkdtempSync(join(tmpdir(), 'library-mongo-test-'));
process.env.DATA_DIR = dataDir;
const store = require('../data/store.js');
const { signAccessToken } = require('../services/authService.js');
const bcrypt = require('bcryptjs');

/** An in-memory "database": collection name -> items, plus a log of every save. */
const createFakeDb = () => {
  const tables = new Map();
  const saves = [];
  return {
    tables,
    saves,
    load: async (name) => structuredClone(tables.get(name) ?? []),
    save: async (name, { upserts, deletedIds }) => {
      saves.push({ name, upserts: structuredClone(upserts), deletedIds });
      const rows = new Map((tables.get(name) ?? []).map((item) => [item.id, item]));
      upserts.forEach((item) => rows.set(item.id, structuredClone(item)));
      deletedIds.forEach((id) => rows.delete(id));
      tables.set(name, [...rows.values()].sort((a, b) => a.id - b.id));
    },
  };
};

const db = createFakeDb();
let app;

const user = (id, name, role) => ({ id, name, email: `${name.toLowerCase()}@example.com`, passwordHash: bcrypt.hashSync('correct-password', 4), role });
const as = (account) => ({ Authorization: `Bearer ${signAccessToken(account).token}` });
const bob = user(1, 'Bob', 'librarian');
const ana = user(2, 'Ana', 'student');

beforeAll(async () => {
  db.tables.set('users', [bob, ana]);
  await store.useAdapter(db);
  app = require('../app.js'); // loaded AFTER the storage is chosen, like server.js does
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

describe('MongoDB mode: the data layer', () => {
  it('saves the books and copies that ship with the project into an empty database', () => {
    expect(db.tables.get('books').length).toBeGreaterThan(0);
    expect(db.tables.get('copies').length).toBeGreaterThan(0);
    expect(store.readData('books')).toEqual(db.tables.get('books'));
  });

  it('keeps what is already in the database (no second seeding)', async () => {
    const other = createFakeDb();
    other.tables.set('books', [{ id: 77, title: 'Only book', authors: ['A'], isbn: '1', domains: ['X'] }]);
    const savesBefore = other.saves.length;
    const keep = store.readData('books');
    await store.useAdapter(other);
    expect(store.readData('books')).toHaveLength(1);
    expect(other.saves.length).toBe(savesBefore + 1); // only "copies" was empty and got the seed
    await store.useAdapter(db); // back to the main fake database
    expect(store.readData('books')).toEqual(keep);
  });

  it('readData gives a copy: changing it does nothing until writeData', () => {
    const books = store.readData('books');
    books[0].title = 'CHANGED';
    expect(store.readData('books')[0].title).not.toBe('CHANGED');
  });

  it('writeData updates the memory at once and saves only what changed, in order', async () => {
    const copies = store.readData('copies');
    db.saves.length = 0;
    copies[0].status = 'lost';
    store.writeData('copies', copies);
    expect(store.readData('copies')[0].status).toBe('lost'); // visible before the save finishes
    await store.flush();
    expect(db.saves).toHaveLength(1);
    expect(db.saves[0]).toMatchObject({ name: 'copies', deletedIds: [] });
    expect(db.saves[0].upserts.map((item) => item.id)).toEqual([copies[0].id]);
  });

  it('does not save when nothing changed', async () => {
    db.saves.length = 0;
    store.writeData('copies', store.readData('copies'));
    await store.flush();
    expect(db.saves).toEqual([]);
  });

  it('saves new and removed items', async () => {
    const loans = store.readData('loans');
    db.saves.length = 0;
    store.writeData('loans', [{ id: 1, userId: 2, copyId: 1 }, { id: 2, userId: 2, copyId: 2 }]);
    store.writeData('loans', [{ id: 2, userId: 2, copyId: 2 }]);
    await store.flush();
    expect(db.saves.map((entry) => [entry.upserts.length, entry.deletedIds])).toEqual([[2, []], [0, [1]]]);
    expect(loans).toEqual([]);
    expect(db.tables.get('loans')).toEqual([{ id: 2, userId: 2, copyId: 2 }]);
    store.writeData('loans', []);
    await store.flush();
  });

  it('refuses an unknown collection', () => {
    expect(() => store.readData('cats')).toThrow(/Unknown collection/);
  });

  it('reports a failed save on flush, and later saves still work', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const original = db.save;
    db.save = async () => {
      throw new Error('connection lost');
    };
    store.writeData('loans', [{ id: 9, userId: 2, copyId: 1 }]);
    await expect(store.flush()).rejects.toThrow('connection lost');
    db.save = original;
    store.writeData('loans', []);
    await expect(store.flush()).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });

  it('diffCollection finds changed, new and removed items', () => {
    expect(store.diffCollection([{ id: 1, a: 1 }, { id: 2, a: 2 }], [{ id: 2, a: 3 }, { id: 3, a: 4 }])).toEqual({
      upserts: [{ id: 2, a: 3 }, { id: 3, a: 4 }],
      deletedIds: [1],
    });
  });
});

describe('MongoDB mode: the API works exactly the same', () => {
  it('a student reserves a book, the librarian lends it and takes it back; everything is in the database', async () => {
    const reserved = (await request(app).post('/api/reservations').set(as(ana)).send({ bookId: 1 }).expect(201)).body.reservation;
    expect(reserved.status).toBe('reserved');

    const loan = (await request(app).post('/api/librarian/loans').set(as(bob)).send({ reservationId: reserved.id }).expect(201)).body.loan;
    expect(loan).toMatchObject({ userId: 2, returnedAt: null });

    const mine = await request(app).get('/api/me/loans?status=active').set(as(ana)).expect(200);
    expect(mine.body.loans).toHaveLength(1);

    await request(app).patch(`/api/librarian/loans/${loan.id}/return`).set(as(bob)).expect(200);
    await store.flush();

    expect(db.tables.get('loans')).toHaveLength(1);
    expect(db.tables.get('loans')[0].returnedAt).toEqual(expect.any(String));
    expect(db.tables.get('reservations')[0].status).toBe('fulfilled');
    expect(db.tables.get('copies').find((item) => item.id === loan.copyId).status).toBe('available');
  });

  it('login works with accounts stored in the database', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'ana@example.com', password: 'correct-password' }).expect(200);
    expect(res.body.user.role).toBe('student');
  });

  it('the catalog and the health check read from the database', async () => {
    await request(app).get('/api/health').expect(200);
    const res = await request(app).get('/api/books?limit=50').expect(200);
    expect(res.body.pagination.total).toBe(db.tables.get('books').length);
  });
});
