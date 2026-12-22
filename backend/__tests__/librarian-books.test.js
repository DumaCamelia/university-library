import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { validateBookInput } = require('../services/bookValidation.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const student = addUser(dataDir, { id: 2, email: 'ana@example.com', role: 'student' });
const asLibrarian = { Authorization: `Bearer ${signAccessToken(librarian).token}` };
const asStudent = { Authorization: `Bearer ${signAccessToken(student).token}` };

const newBook = {
  title: 'JavaScript: The Good Parts',
  authors: ['Douglas Crockford'],
  isbn: '978-0-596-51774-8',
  domains: ['JavaScript'],
};

afterAll(() => cleanup());

describe('validateBookInput', () => {
  it('keeps only the known fields, trimmed, with the ISBN cleaned', () => {
    const { errors, value } = validateBookInput({ ...newBook, id: 99, title: '  Padded  ', extra: true });
    expect(errors).toEqual([]);
    expect(value).toEqual({ title: 'Padded', authors: ['Douglas Crockford'], isbn: '9780596517748', domains: ['JavaScript'] });
  });

  it('reports every missing field when creating', () => {
    expect(validateBookInput({}).errors).toEqual([
      'title is required',
      'authors is required',
      'isbn is required',
      'domains is required',
    ]);
  });

  it('allows a partial body for an update, but not an empty one', () => {
    expect(validateBookInput({ title: 'New' }, { partial: true })).toEqual({ errors: [], value: { title: 'New' } });
    expect(validateBookInput({ id: 5 }, { partial: true }).errors[0]).toMatch(/at least one field/);
  });

  it.each([null, 'text', 42, ['a']])('rejects the body %j', (body) => {
    expect(validateBookInput(body).errors).toEqual(['The request body must be a JSON object']);
  });
});

describe('access to /api/librarian/books', () => {
  it('returns 401 without a token', async () => {
    await request(app).post('/api/librarian/books').send(newBook).expect(401);
    await request(app).patch('/api/librarian/books/1').send({ title: 'x' }).expect(401);
  });

  it('returns 403 for a student', async () => {
    await request(app).post('/api/librarian/books').set(asStudent).send(newBook).expect(403);
    await request(app).patch('/api/librarian/books/1').set(asStudent).send({ title: 'x' }).expect(403);
  });
});

describe('POST /api/librarian/books', () => {
  it('adds a book with 0 copies and stores a clean ISBN', async () => {
    const res = await request(app).post('/api/librarian/books').set(asLibrarian).send(newBook).expect(201);
    expect(res.body.success).toBe(true);
    expect(res.body.book).toEqual({
      id: 14,
      title: 'JavaScript: The Good Parts',
      authors: ['Douglas Crockford'],
      isbn: '9780596517748',
      domains: ['JavaScript'],
      totalCopies: 0,
      availableCopies: 0,
    });

    // The book is now in the public catalog
    const found = await request(app).get('/api/books/14').expect(200);
    expect(found.body.book.title).toBe('JavaScript: The Good Parts');
    const searched = await request(app).get('/api/books?isbn=0-596-51774').expect(200);
    expect(searched.body.books.map((book) => book.id)).toEqual([14]);
  });

  it('ignores an id sent by the client', async () => {
    const res = await request(app)
      .post('/api/librarian/books')
      .set(asLibrarian)
      .send({ ...newBook, id: 1, isbn: '9780132350884' })
      .expect(201);
    expect(res.body.book.id).toBe(15);
  });

  it('returns 409 for an ISBN already in the catalog, however it is written', async () => {
    // 978-1491954461 belongs to the first seed book
    const res = await request(app)
      .post('/api/librarian/books')
      .set(asLibrarian)
      .send({ ...newBook, isbn: '9781-491-95446-1' })
      .expect(409);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/already exists/);
  });

  it.each([
    ['a missing title', { title: undefined }],
    ['an empty title', { title: '   ' }],
    ['a title that is not text', { title: 123 }],
    ['an empty list of authors', { authors: [] }],
    ['authors that are not a list', { authors: 'Douglas Crockford' }],
    ['an author that is not text', { authors: [{ name: 'x' }] }],
    ['an ISBN with a wrong check digit', { isbn: '978-0-596-51774-9' }],
    ['an ISBN that is not text', { isbn: 9780596517748 }],
    ['an empty list of domains', { domains: [] }],
  ])('returns 400 for %s', async (_label, change) => {
    const res = await request(app)
      .post('/api/librarian/books')
      .set(asLibrarian)
      .send({ ...newBook, isbn: '9780306406157', ...change })
      .expect(400);
    expect(res.body.success).toBe(false);
  });

  it('returns 400 when there is no body', async () => {
    await request(app).post('/api/librarian/books').set(asLibrarian).expect(400);
  });

  it('does not save anything when the data is invalid', async () => {
    const before = await request(app).get('/api/books?limit=50').expect(200);
    await request(app).post('/api/librarian/books').set(asLibrarian).send({ title: 'Only a title' }).expect(400);
    const after = await request(app).get('/api/books?limit=50').expect(200);
    expect(after.body.pagination.total).toBe(before.body.pagination.total);
  });
});

describe('PATCH /api/librarian/books/:id', () => {
  it('changes only the given fields', async () => {
    const before = (await request(app).get('/api/books/1')).body.book;
    const res = await request(app)
      .patch('/api/librarian/books/1')
      .set(asLibrarian)
      .send({ title: 'MongoDB: The Definitive Guide, 3rd Edition', domains: ['MongoDB', 'Databases'] })
      .expect(200);

    expect(res.body.book).toMatchObject({
      id: 1,
      title: 'MongoDB: The Definitive Guide, 3rd Edition',
      domains: ['MongoDB', 'Databases'],
      authors: before.authors,
      isbn: before.isbn,
      totalCopies: 2,
    });
    expect((await request(app).get('/api/books/1')).body.book.title).toBe('MongoDB: The Definitive Guide, 3rd Edition');
  });

  it('lets a book keep its own ISBN', async () => {
    await request(app).patch('/api/librarian/books/1').set(asLibrarian).send({ isbn: '978-1-4919-5446-1' }).expect(200);
  });

  it('returns 409 when the ISBN belongs to another book', async () => {
    // 9780596517748 was added above as book 14
    await request(app).patch('/api/librarian/books/1').set(asLibrarian).send({ isbn: '9780596517748' }).expect(409);
  });

  it('returns 404 when the book does not exist', async () => {
    const res = await request(app).patch('/api/librarian/books/9999').set(asLibrarian).send({ title: 'x' }).expect(404);
    expect(res.body).toEqual({ success: false, message: 'Book 9999 does not exist' });
  });

  it.each(['abc', '0', '-1', '1.5'])('returns 400 for the id "%s"', async (id) => {
    await request(app).patch(`/api/librarian/books/${id}`).set(asLibrarian).send({ title: 'x' }).expect(400);
  });

  it.each([
    ['an empty body', {}],
    ['only unknown fields', { id: 7, price: 10 }],
    ['an invalid title', { title: '' }],
    ['an invalid ISBN', { isbn: '123' }],
  ])('returns 400 for %s', async (_label, body) => {
    await request(app).patch('/api/librarian/books/1').set(asLibrarian).send(body).expect(400);
  });

  it('never changes the id', async () => {
    const res = await request(app).patch('/api/librarian/books/2').set(asLibrarian).send({ id: 50, title: 'Renamed' }).expect(200);
    expect(res.body.book.id).toBe(2);
  });
});
