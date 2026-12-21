import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, cleanup } = createTestApp();
const { withAvailability, filterBooks, getBook, paginate } = require('../services/bookService.js');
afterAll(cleanup);

describe('withAvailability', () => {
  const books = [{ id: 1 }, { id: 2 }];
  const copies = [
    { id: 1, bookId: 1, status: 'available' },
    { id: 2, bookId: 1, status: 'borrowed' },
    { id: 3, bookId: 1, status: 'available' },
    { id: 4, bookId: 2, status: 'lost' },
  ];

  it('counts only the available copies of each book', () => {
    const [first, second] = withAvailability(books, copies);
    expect(first).toMatchObject({ totalCopies: 3, availableCopies: 2 });
    expect(second).toMatchObject({ totalCopies: 1, availableCopies: 0 });
  });

  it('a book without copies has 0 copies', () => {
    expect(withAvailability([{ id: 9 }], [])[0]).toMatchObject({ totalCopies: 0, availableCopies: 0 });
  });
});

describe('GET /api/books', () => {
  it('returns 200 with the books and their available copies', async () => {
    const res = await request(app).get('/api/books').expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.pagination).toMatchObject({ page: 1, limit: 10, total: 13, pages: 2 });
    expect(res.body.books).toHaveLength(10);
    expect(res.body.books[0]).toMatchObject({
      title: expect.any(String),
      authors: expect.any(Array),
      isbn: expect.any(String),
      domains: expect.any(Array),
      totalCopies: 2,
      availableCopies: 2,
    });
  });

  it('is public (no authentication required)', async () => {
    await request(app).get('/api/books').expect(200);
  });
});

describe('filterBooks', () => {
  const books = [
    { id: 1, title: 'Learning React', authors: ['Alex Banks', 'Eve Porcello'], isbn: '978-1491954621', domains: ['React'] },
    { id: 2, title: 'Node.js Design Patterns', authors: ['Mario Casciaro'], isbn: '978-1783287314', domains: ['Node.js'] },
  ];

  it('searches the title, ignoring case', () => {
    expect(filterBooks(books, { title: 'REACT' }).map((b) => b.id)).toEqual([1]);
  });

  it('searches any author', () => {
    expect(filterBooks(books, { author: 'porcello' }).map((b) => b.id)).toEqual([1]);
  });

  it('searches the ISBN with or without hyphens', () => {
    expect(filterBooks(books, { isbn: '9781783287314' }).map((b) => b.id)).toEqual([2]);
    expect(filterBooks(books, { isbn: '978-1491' }).map((b) => b.id)).toEqual([1]);
  });

  it('matches the domain exactly, ignoring case', () => {
    expect(filterBooks(books, { domain: 'node.js' }).map((b) => b.id)).toEqual([2]);
    expect(filterBooks(books, { domain: 'node' })).toEqual([]);
  });

  it('combines the filters and ignores empty ones', () => {
    expect(filterBooks(books, { title: 'react', domain: 'Node.js' })).toEqual([]);
    expect(filterBooks(books, { title: '', author: '' })).toHaveLength(2);
  });
});

describe('paginate', () => {
  const items = [1, 2, 3, 4, 5, 6, 7];

  it('returns the requested page and the pagination details', () => {
    expect(paginate(items, 2, 3)).toEqual({
      items: [4, 5, 6],
      pagination: { page: 2, limit: 3, total: 7, pages: 3 },
    });
  });

  it('the last page can be shorter and a page past the end is empty', () => {
    expect(paginate(items, 3, 3).items).toEqual([7]);
    expect(paginate(items, 4, 3).items).toEqual([]);
  });
});

describe('GET /api/books - search and pagination', () => {
  it('filters by domain and echoes the filters', async () => {
    const res = await request(app).get('/api/books?domain=react').expect(200);
    expect(res.body.books.length).toBeGreaterThan(0);
    res.body.books.forEach((book) => expect(book.domains.map((d) => d.toLowerCase())).toContain('react'));
    expect(res.body.filters).toEqual({ title: null, author: null, isbn: null, domain: 'react' });
  });

  it('searches by title and by ISBN', async () => {
    const byTitle = await request(app).get('/api/books?title=mongodb').expect(200);
    expect(byTitle.body.books.length).toBeGreaterThan(0);
    const isbn = byTitle.body.books[0].isbn.replace('-', '');
    const byIsbn = await request(app).get(`/api/books?isbn=${isbn}`).expect(200);
    expect(byIsbn.body.books[0].isbn).toBe(byTitle.body.books[0].isbn);
  });

  it('returns an empty list when nothing matches', async () => {
    const res = await request(app).get('/api/books?title=zzzzzz').expect(200);
    expect(res.body.books).toEqual([]);
    expect(res.body.pagination).toMatchObject({ total: 0, pages: 0 });
  });

  it('paginates with page and limit', async () => {
    const res = await request(app).get('/api/books?page=2&limit=5').expect(200);
    expect(res.body.books).toHaveLength(5);
    expect(res.body.pagination).toEqual({ page: 2, limit: 5, total: 13, pages: 3 });
  });

  it('caps the limit at 50', async () => {
    const res = await request(app).get('/api/books?limit=500').expect(200);
    expect(res.body.pagination.limit).toBe(50);
  });

  it.each(['page=0', 'page=abc', 'limit=-1', 'limit=2.5'])('rejects %s with 400', async (query) => {
    const res = await request(app).get(`/api/books?${query}`).expect(400);
    expect(res.body.success).toBe(false);
  });

  it('ignores a repeated parameter instead of failing', async () => {
    await request(app).get('/api/books?title=a&title=b').expect(200);
  });
});

describe('getBook', () => {
  it('returns the book with its availability', () => {
    expect(getBook(1)).toMatchObject({ id: 1, totalCopies: 2, availableCopies: 2 });
  });

  it('returns undefined for an unknown id', () => {
    expect(getBook(9999)).toBeUndefined();
  });
});

describe('GET /api/books/:id', () => {
  it('returns one book with its copies count', async () => {
    const res = await request(app).get('/api/books/1').expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.book).toMatchObject({ id: 1, totalCopies: 2, availableCopies: 2 });
    expect(res.body.book.title).toEqual(expect.any(String));
  });

  it('returns 404 when the book does not exist', async () => {
    const res = await request(app).get('/api/books/9999').expect(404);
    expect(res.body).toEqual({ success: false, message: 'Book 9999 does not exist' });
  });

  it.each(['abc', '0', '-3', '1.5'])('returns 400 for the invalid id "%s"', async (id) => {
    const res = await request(app).get(`/api/books/${id}`).expect(400);
    expect(res.body.success).toBe(false);
  });
});
