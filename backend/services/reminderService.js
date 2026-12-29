/**
 * Reminder e-mails: a student gets one e-mail when a loan is due in 2 days or less.
 *
 * A loan gets the field reminderSentAt when its e-mail was sent, so running the job again
 * (or restarting the server) never sends the same reminder twice. An extension clears the field,
 * because the loan has a new due date.
 */
const { readData, writeData } = require('../data/store');
const { isMailEnabled, sendMail } = require('./mailer');
const { isActive } = require('./loanService');

const REMINDER_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Loans not returned, due within REMINDER_DAYS days from now, without a reminder yet. */
const loansDueSoon = (loans, now) =>
  loans.filter((loan) => {
    if (!isActive(loan) || loan.reminderSentAt) return false;
    const due = new Date(loan.dueDate).getTime();
    return due > now.getTime() && due - now.getTime() <= REMINDER_DAYS * DAY_MS;
  });

/** The text of the e-mail. */
const buildMessage = (student, bookTitle, dueDate) => ({
  to: student.email,
  subject: `Reminder: "${bookTitle}" is due on ${dueDate.slice(0, 10)}`,
  text:
    `Hello ${student.name},\n\n` +
    `the book "${bookTitle}" is due on ${dueDate.slice(0, 10)}. ` +
    'Please return it on time: every started day of delay costs 0.50 RON.\n\n' +
    'University Library',
});

/**
 * Sends the reminders that are due now.
 * @param {Date} [now]
 * @returns {Promise<{enabled: boolean, sent: number, failed: number}>}
 *   enabled is false (and nothing is sent) when no SMTP server is configured
 */
const sendDueReminders = async (now = new Date()) => {
  if (!isMailEnabled()) return { enabled: false, sent: 0, failed: 0 };

  const loans = readData('loans');
  const users = readData('users');
  const copies = readData('copies');
  const books = readData('books');
  let sent = 0;
  let failed = 0;

  for (const loan of loansDueSoon(loans, now)) {
    const student = users.find((user) => user.id === loan.userId);
    const copy = copies.find((item) => item.id === loan.copyId);
    const book = books.find((item) => item.id === copy?.bookId);
    if (!student?.email || !book) continue;
    try {
      await sendMail(buildMessage(student, book.title, loan.dueDate));
      loan.reminderSentAt = now.toISOString();
      sent += 1;
    } catch (error) {
      failed += 1; // the loan stays without reminderSentAt, so the next run tries again
      console.error(`Reminder for loan ${loan.id} failed:`, error.message);
    }
  }
  if (sent > 0) writeData('loans', loans);
  return { enabled: true, sent, failed };
};

module.exports = { REMINDER_DAYS, loansDueSoon, sendDueReminders };
