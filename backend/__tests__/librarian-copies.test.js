import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { readData, writeData } = require('../data/store.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const student = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
const asLibrarian = { Authorization: `Bearer ${signAccessToken(librarian).token}` };
const asStudent = { Authorization: `Bearer ${signAccessToken(student).token}` };

afterAll(() => cleanup());

describe('access', () => {
  it.each([
    ['post', '/api/librarian/books/1/copies'],
    ['patch', '/api/librarian/copies/1'],
    ['get', '/api/librarian/copies'],
    ['get', '/api/librarian/students'],
  ])('%s %s: 401 without a token, 403 for a student', async (method, url) => {
    await request(app)[method](url).expect(401);
    await request(app)[method](url).set(asStudent).expect(403);
  });
});

describe('POST /api/librarian/books/:id/copies', () => {
  it('adds a copy with the next generated code, available, and the catalog counts it', async () => {
    const res = await request(app).post('/api/librarian/books/1/copies').set(asLibrarian).expect(201);
    expect(res.body.copy).toEqual({
      id: 27,
      bookId: 1,
      code: 'LIB-0001-03',
      status: 'available',
      bookTitle: 'MongoDB: The Definitive Guide',
    });

    const book = (await request(app).get('/api/books/1')).body.book;
    expect(book).toMatchObject({ totalCopies: 3, availableCopies: 3 });
  });

  it('continues the numbering and never reuses a code', async () => {
    const res = await request(app).post('/api/librarian/books/1/copies').set(asLibrarian).expect(201);
    expect(res.body.copy.code).toBe('LIB-0001-04');
  });

  it('accepts a custom code, in upper case', async () => {
    const res = await request(app)
      .post('/api/librarian/books/2/copies')
      .set(asLibrarian)
      .send({ code: ' lib-donated-1 ' })
      .expect(201);
    expect(res.body.copy.code).toBe('LIB-DONATED-1');
  });

  it('returns 409 when the code is already used (even in another letter case)', async () => {
    const res = await request(app).post('/api/librarian/books/3/copies').set(asLibrarian).send({ code: 'lib-0001-01' }).expect(409);
    expect(res.body.message).toMatch(/already exists/);
  });

  it.each([123, '', '   ', 'has space', 'é-é', 'x'.repeat(31), { a: 1 }])('returns 400 for the code %j', async (code) => {
    await request(app).post('/api/librarian/books/1/copies').set(asLibrarian).send({ code }).expect(400);
  });

  it('returns 404 when the book does not exist', async () => {
    const res = await request(app).post('/api/librarian/books/9999/copies').set(asLibrarian).expect(404);
    expect(res.body).toEqual({ success: false, message: 'Book 9999 does not exist' });
  });

  it.each(['abc', '0', '-2'])('returns 400 for the book id "%s"', async (id) => {
    await request(app).post(`/api/librarian/books/${id}/copies`).set(asLibrarian).expect(400);
  });
});

describe('PATCH /api/librarian/copies/:id', () => {
  it('marks a copy as lost, and the catalog stops counting it as available', async () => {
    const res = await request(app).patch('/api/librarian/copies/3').set(asLibrarian).send({ status: 'lost' }).expect(200);
    expect(res.body.copy).toMatchObject({ id: 3, bookId: 2, status: 'lost' });

    const book = (await request(app).get('/api/books/2')).body.book;
    expect(book.availableCopies).toBe(book.totalCopies - 1);
  });

  it('puts a lost copy back on the shelf', async () => {
    const res = await request(app).patch('/api/librarian/copies/3').set(asLibrarian).send({ status: 'available' }).expect(200);
    expect(res.body.copy.status).toBe('available');
  });

  it.each(['borrowed', 'reserved'])('returns 409 when the copy is %s', async (status) => {
    const copies = readData('copies');
    copies.find((copy) => copy.id === 5).status = status;
    writeData('copies', copies);

    const res = await request(app).patch('/api/librarian/copies/5').set(asLibrarian).send({ status: 'lost' }).expect(409);
    expect(res.body.message).toMatch(new RegExp(`is ${status}`));
    expect(readData('copies').find((copy) => copy.id === 5).status).toBe(status);
  });

  it.each([
    ['borrowed (set only by loans)', { status: 'borrowed' }],
    ['reserved (set only by reservations)', { status: 'reserved' }],
    ['an unknown status', { status: 'broken' }],
    ['a status that is not text', { status: 5 }],
    ['a missing status', {}],
  ])('returns 400 for %s', async (_label, body) => {
    const res = await request(app).patch('/api/librarian/copies/1').set(asLibrarian).send(body).expect(400);
    expect(res.body.message).toMatch(/status must be one of/);
  });

  it('returns 400 when there is no body', async () => {
    await request(app).patch('/api/librarian/copies/1').set(asLibrarian).expect(400);
  });

  it('returns 404 when the copy does not exist', async () => {
    await request(app).patch('/api/librarian/copies/9999').set(asLibrarian).send({ status: 'lost' }).expect(404);
  });

  it.each(['abc', '0', '1.5'])('returns 400 for the copy id "%s"', async (id) => {
    await request(app).patch(`/api/librarian/copies/${id}`).set(asLibrarian).send({ status: 'lost' }).expect(400);
  });
});

describe('GET /api/librarian/copies', () => {
  it('lists the copies with their book title, paginated', async () => {
    const res = await request(app).get('/api/librarian/copies?limit=5').set(asLibrarian).expect(200);
    expect(res.body.copies).toHaveLength(5);
    expect(res.body.copies[0]).toMatchObject({ id: 1, code: 'LIB-0001-01', bookTitle: 'MongoDB: The Definitive Guide' });
    expect(res.body.pagination).toMatchObject({ page: 1, limit: 5, total: 29, pages: 6 });
  });

  it('filters by book and by status', async () => {
    const byBook = await request(app).get('/api/librarian/copies?bookId=1&limit=50').set(asLibrarian).expect(200);
    expect(byBook.body.copies.every((copy) => copy.bookId === 1)).toBe(true);
    expect(byBook.body.pagination.total).toBe(4);

    await request(app).patch('/api/librarian/copies/1').set(asLibrarian).send({ status: 'lost' }).expect(200);
    const lost = await request(app).get('/api/librarian/copies?status=lost').set(asLibrarian).expect(200);
    expect(lost.body.copies.map((copy) => copy.id)).toEqual([1]);
    expect(lost.body.filters).toEqual({ status: 'lost', bookId: null });
  });

  it.each(['status=broken', 'bookId=abc', 'bookId=0', 'page=0', 'limit=x'])('returns 400 for ?%s', async (query) => {
    await request(app).get(`/api/librarian/copies?${query}`).set(asLibrarian).expect(400);
  });
});

describe('GET /api/librarian/students', () => {
  it('lists only the students, without librarians or password hashes', async () => {
    const res = await request(app).get('/api/librarian/students').set(asLibrarian).expect(200);
    expect(res.body.students).toEqual([
      { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' },
      { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' },
    ]);
    expect(res.body.pagination).toEqual({ page: 1, limit: 10, total: 2, pages: 1 });
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('paginates', async () => {
    const res = await request(app).get('/api/librarian/students?page=2&limit=1').set(asLibrarian).expect(200);
    expect(res.body.students.map((user) => user.id)).toEqual([3]);
  });
});
