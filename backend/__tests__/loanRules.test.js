import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  LOAN_DAYS,
  EXTENSION_DAYS,
  PENALTY_PER_DAY,
  MAX_ACTIVE_LOANS,
  addDays,
  computeDueDate,
  extendDueDate,
  daysOverdue,
  computePenalty,
} = require('../services/loanRules.js');

const DAY = 24 * 60 * 60 * 1000;
const loanedAt = '2026-01-01T10:00:00.000Z';
const dueDate = '2026-01-15T10:00:00.000Z'; // 14 days later

describe('rule constants', () => {
  it('match the requirements', () => {
    expect([LOAN_DAYS, EXTENSION_DAYS, PENALTY_PER_DAY, MAX_ACTIVE_LOANS]).toEqual([14, 7, 0.5, 5]);
  });
});

describe('computeDueDate / extendDueDate', () => {
  it('a loan lasts 14 days', () => {
    expect(computeDueDate(loanedAt)).toBe(dueDate);
  });

  it('an extension adds 7 days', () => {
    expect(extendDueDate(dueDate)).toBe('2026-01-22T10:00:00.000Z');
  });

  it('works across month and year ends', () => {
    expect(computeDueDate('2026-12-25T08:30:00.000Z')).toBe('2027-01-08T08:30:00.000Z');
  });

  it('accepts a Date and never changes it', () => {
    const start = new Date(loanedAt);
    expect(computeDueDate(start)).toBe(dueDate);
    expect(start.toISOString()).toBe(loanedAt);
  });

  it('addDays supports 0 and negative values', () => {
    expect(addDays(loanedAt, 0)).toBe(loanedAt);
    expect(addDays(dueDate, -14)).toBe(loanedAt);
  });

  it.each(['not a date', '', undefined, null, 12345, {}])('rejects the invalid date %j', (value) => {
    expect(() => computeDueDate(value)).toThrow(TypeError);
  });
});

describe('daysOverdue', () => {
  const at = (offsetMs) => new Date(new Date(dueDate).getTime() + offsetMs).toISOString();

  it('is 0 when returned early or exactly on the due moment', () => {
    expect(daysOverdue(dueDate, '2026-01-02T10:00:00.000Z')).toBe(0);
    expect(daysOverdue(dueDate, dueDate)).toBe(0);
  });

  it('counts every started day: 1 ms late is 1 day', () => {
    expect(daysOverdue(dueDate, at(1))).toBe(1);
    expect(daysOverdue(dueDate, at(DAY))).toBe(1);
  });

  it('1 ms after a full day is the next day', () => {
    expect(daysOverdue(dueDate, at(DAY + 1))).toBe(2);
    expect(daysOverdue(dueDate, at(10 * DAY))).toBe(10);
  });

  it('accepts Date objects', () => {
    expect(daysOverdue(new Date(dueDate), new Date(at(3 * DAY)))).toBe(3);
  });

  it('rejects an invalid date', () => {
    expect(() => daysOverdue(dueDate, 'yesterday')).toThrow(TypeError);
  });
});

describe('computePenalty', () => {
  const lateBy = (days) => new Date(new Date(dueDate).getTime() + days * DAY).toISOString();

  it('is 0 RON when the book is not late', () => {
    expect(computePenalty(dueDate, loanedAt)).toBe(0);
    expect(computePenalty(dueDate, dueDate)).toBe(0);
  });

  it('is 0.50 RON for each day of delay', () => {
    expect(computePenalty(dueDate, lateBy(1))).toBe(0.5);
    expect(computePenalty(dueDate, lateBy(2))).toBe(1);
    expect(computePenalty(dueDate, lateBy(7))).toBe(3.5);
    expect(computePenalty(dueDate, lateBy(100))).toBe(50);
  });

  it('a few hours late costs one day', () => {
    expect(computePenalty(dueDate, '2026-01-15T14:00:00.000Z')).toBe(0.5);
  });

  it('uses the extended due date after an extension', () => {
    const extended = extendDueDate(dueDate);
    expect(computePenalty(extended, '2026-01-22T10:00:00.000Z')).toBe(0); // returned on the new due date
    expect(computePenalty(dueDate, '2026-01-22T10:00:00.000Z')).toBe(3.5); // the same return, without the extension
  });
});
