import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addUser, createTestApp } from './helpers.js';

const require = createRequire(import.meta.url);
const { app, dataDir, cleanup } = createTestApp();
const { signAccessToken } = require('../services/authService.js');
const { readData, writeData } = require('../data/store.js');
const mailer = require('../services/mailer.js');
const reminders = require('../services/reminderService.js');
const loanService = require('../services/loanService.js');
const scheduler = require('../services/scheduler.js');

const librarian = addUser(dataDir, { id: 1, name: 'Bob', email: 'bob@example.com', role: 'librarian' });
const ana = addUser(dataDir, { id: 2, name: 'Ana', email: 'ana@example.com', role: 'student' });
addUser(dataDir, { id: 3, name: 'Dan', email: 'dan@example.com', role: 'student' });
const as = (user) => ({ Authorization: `Bearer ${signAccessToken(user).token}` });

const NOW = new Date('2026-05-10T09:00:00.000Z');
const inDays = (days) => new Date(NOW.getTime() + days * 86400000).toISOString();
const loan = (id, userId, copyId, dueDate, extra = {}) => ({ id, userId, copyId, loanedAt: '2026-04-26T09:00:00.000Z', dueDate, returnedAt: null, extended: false, penalty: 0, ...extra });

let fake;
beforeEach(() => {
  fake = { sendMail: vi.fn().mockResolvedValue({}) };
  mailer.setTransport(fake);
});
afterEach(() => {
  mailer.setTransport(null);
  vi.restoreAllMocks();
});
afterAll(() => cleanup());

describe('who gets a reminder', () => {
  it('only active loans due within 2 days that were not reminded yet', () => {
    const loans = [
      loan(1, 2, 1, inDays(1)), // yes
      loan(2, 2, 2, inDays(2)), // yes: exactly 2 days
      loan(3, 2, 3, inDays(3)), // too early
      loan(4, 2, 4, inDays(-1)), // already late
      loan(5, 2, 5, inDays(1), { returnedAt: inDays(-1) }), // returned
      loan(6, 2, 6, inDays(1), { reminderSentAt: inDays(-0.5) }), // already reminded
    ];
    expect(reminders.loansDueSoon(loans, NOW).map((item) => item.id)).toEqual([1, 2]);
  });
});

describe('sending the reminders', () => {
  it('sends one e-mail per loan, with the title and due date, and remembers it', async () => {
    writeData('loans', [loan(1, 2, 1, inDays(1)), loan(2, 3, 3, inDays(5))]);
    const result = await reminders.sendDueReminders(NOW);

    expect(result).toEqual({ enabled: true, sent: 1, failed: 0 });
    expect(fake.sendMail).toHaveBeenCalledTimes(1);
    const message = fake.sendMail.mock.calls[0][0];
    expect(message.to).toBe('ana@example.com');
    expect(message.subject).toContain('MongoDB: The Definitive Guide');
    expect(message.subject).toContain(inDays(1).slice(0, 10));
    expect(message.text).toContain('Hello Ana');
    expect(readData('loans')[0].reminderSentAt).toBe(NOW.toISOString());
    expect(readData('loans')[1].reminderSentAt).toBeUndefined();
  });

  it('never sends the same reminder twice', async () => {
    writeData('loans', [loan(1, 2, 1, inDays(1))]);
    await reminders.sendDueReminders(NOW);
    const second = await reminders.sendDueReminders(new Date(NOW.getTime() + 3600000));
    expect(second.sent).toBe(0);
    expect(fake.sendMail).toHaveBeenCalledTimes(1);
  });

  it('keeps going when one e-mail fails, and tries that loan again next time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    writeData('loans', [loan(1, 2, 1, inDays(1)), loan(2, 3, 3, inDays(1))]);
    fake.sendMail.mockRejectedValueOnce(new Error('SMTP down'));

    const result = await reminders.sendDueReminders(NOW);

    expect(result).toEqual({ enabled: true, sent: 1, failed: 1 });
    const saved = readData('loans');
    expect(saved[0].reminderSentAt).toBeUndefined();
    expect(saved[1].reminderSentAt).toBe(NOW.toISOString());
    expect((await reminders.sendDueReminders(NOW)).sent).toBe(1);
  });

  it('an extension clears the reminder, so the new due date gets its own', () => {
    writeData('loans', [loan(1, 2, 1, inDays(1), { reminderSentAt: NOW.toISOString() })]);
    const copies = readData('copies');
    copies[0].status = 'borrowed';
    writeData('copies', copies);
    loanService.extendLoan(1, NOW);
    expect(readData('loans')[0].reminderSentAt).toBeUndefined();
  });

  it('does nothing when e-mail is switched off', async () => {
    mailer.setTransport(null);
    writeData('loans', [loan(1, 2, 1, inDays(1))]);
    expect(await reminders.sendDueReminders(NOW)).toEqual({ enabled: false, sent: 0, failed: 0 });
    expect(readData('loans')[0].reminderSentAt).toBeUndefined();
  });
});

describe('POST /api/librarian/reminders/run', () => {
  it('runs the job now', async () => {
    const soon = new Date(Date.now() + 86400000).toISOString();
    writeData('loans', [loan(1, 2, 1, soon)]);
    const res = await request(app).post('/api/librarian/reminders/run').set(as(librarian)).expect(200);
    expect(res.body).toEqual({ success: true, enabled: true, sent: 1, failed: 0 });
  });

  it('reports enabled: false without SMTP', async () => {
    mailer.setTransport(null);
    const res = await request(app).post('/api/librarian/reminders/run').set(as(librarian)).expect(200);
    expect(res.body.enabled).toBe(false);
  });

  it('is for librarians only', async () => {
    await request(app).post('/api/librarian/reminders/run').expect(401);
    await request(app).post('/api/librarian/reminders/run').set(as(ana)).expect(403);
  });
});

describe('the daily job', () => {
  it('does not start without SMTP_HOST', () => {
    mailer.setTransport(null);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(scheduler.startReminderJob()).toBeNull();
  });

  it('starts with a valid schedule and can be stopped', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const task = scheduler.startReminderJob();
    expect(task).not.toBeNull();
    task.stop();
  });

  it('refuses an invalid cron expression', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('REMINDER_CRON', 'every morning');
    expect(scheduler.startReminderJob()).toBeNull();
    vi.unstubAllEnvs();
  });
});
