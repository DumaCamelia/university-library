/**
 * The daily job that sends the reminder e-mails (node-cron).
 * Started by server.js only, so the tests (which load app.js) never start a timer.
 * REMINDER_CRON = when to run, default every day at 08:00 (server time).
 */
const cron = require('node-cron');
const { isMailEnabled } = require('./mailer');
const { sendDueReminders } = require('./reminderService');

const DEFAULT_SCHEDULE = '0 8 * * *';

/**
 * @returns {{stop: Function}|null} the running task, or null when e-mail is not configured
 */
const startReminderJob = () => {
  if (!isMailEnabled()) {
    console.log('Reminder e-mails are off (SMTP_HOST is not set)');
    return null;
  }
  const schedule = process.env.REMINDER_CRON || DEFAULT_SCHEDULE;
  if (!cron.validate(schedule)) {
    console.error(`REMINDER_CRON "${schedule}" is not a valid cron expression: reminder e-mails are off`);
    return null;
  }
  console.log(`Reminder e-mails run on schedule "${schedule}"`);
  return cron.schedule(schedule, () => {
    sendDueReminders().catch((error) => console.error('Reminder job failed:', error.message));
  });
};

module.exports = { DEFAULT_SCHEDULE, startReminderJob };
