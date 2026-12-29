import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { readData } = require('../data/store.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });

const ISBN = '9780596517748'; // JavaScript: The Good Parts (valid check digit, not in the seed catalog)
const record = {
  title: 'JavaScript: The Good Parts',
  authors: [{ name: 'Douglas Crockford' }],
  subjects: [{ name: 'JavaScript' }, { name: 'Web programming' }, { name: 'JavaScript' }],
  cover: { medium: 'https://covers.openlibrary.org/b/id/1-M.jpg' },
};
const answer = (body, status = 200) => vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });
const stubFetch = (fake) => vi.stubGlobal('fetch', fake);

afterEach(() => vi.unstubAllGlobals());
afterAll(() => cleanup());

describe('GET /api/librarian/books/lookup', () => {
  it('returns the book fields and does not save anything', async () => {
    const fake = answer({ [`ISBN:${ISBN}`]: record });
    stubFetch(fake);
    const before = readData('books').length;

    const res = await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).set(as(librarian)).expect(200);

    expect(res.body.book).toEqual({
      title: 'JavaScript: The Good Parts',
      authors: ['Douglas Crockford'],
      isbn: ISBN,
      domains: ['JavaScript', 'Web programming'],
      coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
    });
    expect(String(fake.mock.calls[0][0])).toBe(`https://openlibrary.org/api/books?bibkeys=ISBN:${ISBN}&format=json&jscmd=data`);
    expect(readData('books')).toHaveLength(before);
  });

  it('accepts an ISBN written with hyphens', async () => {
    stubFetch(answer({ k: record }));
    const res = await request(app).get('/api/librarian/books/lookup?isbn=978-0-596-51774-8').set(as(librarian)).expect(200);
    expect(res.body.book.isbn).toBe(ISBN);
  });

  it('refuses an invalid ISBN without calling Open Library', async () => {
    const fake = answer({});
    stubFetch(fake);
    await request(app).get('/api/librarian/books/lookup?isbn=9780596517749').set(as(librarian)).expect(400);
    await request(app).get('/api/librarian/books/lookup').set(as(librarian)).expect(400);
    expect(fake).not.toHaveBeenCalled();
  });

  it('answers 404 when Open Library does not know the book', async () => {
    stubFetch(answer({}));
    const res = await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).set(as(librarian)).expect(404);
    expect(res.body.message).toContain(ISBN);
  });

  it('answers 502 when Open Library fails, times out or sends nonsense', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(answer({}, 503));
    await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).set(as(librarian)).expect(502);

    stubFetch(vi.fn().mockRejectedValue(new Error('network down')));
    const res = await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).set(as(librarian)).expect(502);
    expect(res.body.message).not.toContain('network down'); // 5xx details stay in the log

    stubFetch(answer({ k: { subjects: [] } }));
    await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).set(as(librarian)).expect(502);
  });

  it('drops a cover link that is not on the Open Library cover server', async () => {
    stubFetch(answer({ k: { ...record, cover: { medium: 'https://evil.example.com/x.jpg' } } }));
    const res = await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).set(as(librarian)).expect(200);
    expect(res.body.book.coverUrl).toBeNull();
  });

  it('is for librarians only', async () => {
    await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).expect(401);
    await request(app).get(`/api/librarian/books/lookup?isbn=${ISBN}`).set(as(ana)).expect(403);
  });
});

describe('POST /api/librarian/books/import', () => {
  it('adds the book to the catalog with its cover, and it can be found by students', async () => {
    stubFetch(answer({ k: record }));
    const res = await request(app).post('/api/librarian/books/import').set(as(librarian)).send({ isbn: ISBN }).expect(201);
    expect(res.body.book).toMatchObject({
      title: 'JavaScript: The Good Parts',
      authors: ['Douglas Crockford'],
      isbn: ISBN,
      domains: ['JavaScript', 'Web programming'],
      coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
      totalCopies: 0,
    });
    const found = await request(app).get(`/api/books?isbn=${ISBN}`).expect(200);
    expect(found.body.books).toHaveLength(1);
  });

  it('answers 409 when the ISBN is already in the catalog', async () => {
    stubFetch(answer({ k: record }));
    await request(app).post('/api/librarian/books/import').set(as(librarian)).send({ isbn: ISBN }).expect(409);
  });

  it('uses the domains sent by the librarian when Open Library has no subjects', async () => {
    const isbn = '9780132350884'; // Clean Code
    stubFetch(answer({ k: { title: 'Clean Code', authors: [{ name: 'Robert C. Martin' }] } }));
    const noDomains = await request(app).post('/api/librarian/books/import').set(as(librarian)).send({ isbn }).expect(400);
    expect(noDomains.body.message).toMatch(/incomplete.*domains/);

    const res = await request(app).post('/api/librarian/books/import').set(as(librarian)).send({ isbn, domains: ['Software'] }).expect(201);
    expect(res.body.book.domains).toEqual(['Software']);
    expect(res.body.book.coverUrl).toBeUndefined();
  });

  it('refuses a book without an author and an invalid ISBN', async () => {
    stubFetch(answer({ k: { title: 'Anonymous', subjects: [{ name: 'Misc' }] } }));
    await request(app).post('/api/librarian/books/import').set(as(librarian)).send({ isbn: '9780201633610' }).expect(400);
    await request(app).post('/api/librarian/books/import').set(as(librarian)).send({ isbn: '123' }).expect(400);
    await request(app).post('/api/librarian/books/import').set(as(librarian)).send({}).expect(400);
  });

  it('is for librarians only', async () => {
    await request(app).post('/api/librarian/books/import').send({ isbn: ISBN }).expect(401);
    await request(app).post('/api/librarian/books/import').set(as(ana)).send({ isbn: ISBN }).expect(403);
  });
});
