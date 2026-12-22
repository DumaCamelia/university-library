import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { cleanIsbn, isValidIsbn10, isValidIsbn13, isValidIsbn } = require('../services/isbn.js');
const { books } = require('../data/books.json');

describe('cleanIsbn', () => {
  it('removes hyphens and spaces and upper-cases the X', () => {
    expect(cleanIsbn(' 978-1-4919-5446-1 ')).toBe('9781491954461');
    expect(cleanIsbn('0-8044-2957-x')).toBe('080442957X');
  });
});

describe('isValidIsbn10', () => {
  it('accepts valid ISBN-10 numbers, including a check digit of X', () => {
    expect(isValidIsbn10('0306406152')).toBe(true);
    expect(isValidIsbn10('080442957X')).toBe(true);
  });

  it('rejects a wrong check digit', () => {
    expect(isValidIsbn10('0306406153')).toBe(false);
  });

  it('rejects a wrong length, letters and an X that is not last', () => {
    expect(isValidIsbn10('030640615')).toBe(false);
    expect(isValidIsbn10('03064061520')).toBe(false);
    expect(isValidIsbn10('03064O6152')).toBe(false);
    expect(isValidIsbn10('0X06406152')).toBe(false);
  });
});

describe('isValidIsbn13', () => {
  it('accepts valid ISBN-13 numbers', () => {
    expect(isValidIsbn13('9780306406157')).toBe(true);
    expect(isValidIsbn13('9781491954461')).toBe(true);
  });

  it('rejects a wrong check digit, a wrong length and non-digits', () => {
    expect(isValidIsbn13('9780306406158')).toBe(false);
    expect(isValidIsbn13('978030640615')).toBe(false);
    expect(isValidIsbn13('978030640615X')).toBe(false);
  });
});

describe('isValidIsbn', () => {
  it('accepts both formats, with or without hyphens and spaces', () => {
    expect(isValidIsbn('0-306-40615-2')).toBe(true);
    expect(isValidIsbn('978 0 306 40615 7')).toBe(true);
    expect(isValidIsbn('978-0-306-40615-7')).toBe(true);
    expect(isValidIsbn('0-8044-2957-x')).toBe(true);
  });

  it.each(['', '   ', 'abc', '123', '978-0-306-40615-8', '0306406153'])('rejects %j', (value) => {
    expect(isValidIsbn(value)).toBe(false);
  });

  it.each([undefined, null, 9780306406157, ['9780306406157'], { isbn: '9780306406157' }])(
    'rejects the non-string value %j',
    (value) => {
      expect(isValidIsbn(value)).toBe(false);
    }
  );

  it('accepts every ISBN in the seed catalog', () => {
    expect(books.length).toBeGreaterThan(0);
    books.forEach((book) => expect(isValidIsbn(book.isbn), book.isbn).toBe(true));
  });
});
