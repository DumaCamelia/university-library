import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, cleanup } = createTestApp();
const { withAvailability } = require('../services/bookService.js');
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
    expect(res.body.total).toBe(res.body.books.length);
    expect(res.body.books.length).toBeGreaterThan(0);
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
