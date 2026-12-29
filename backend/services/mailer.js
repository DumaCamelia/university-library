/**
 * Sending e-mails (Nodemailer, over SMTP).
 *
 * The SMTP server comes from the environment (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
 * Without SMTP_HOST e-mail is switched off: sendMail() reports "disabled" and nothing is sent,
 * so the application works the same in development and in tests.
 */
const nodemailer = require('nodemailer');

let transport = null;
let customTransport = false;

/** Is e-mail configured? */
const isMailEnabled = () => customTransport || Boolean(process.env.SMTP_HOST);

/** The transport, created on first use from the environment. */
const getTransport = () => {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
};

/** For tests: use a fake transport (an object with sendMail), or null to go back to the environment. */
const setTransport = (fake) => {
  transport = fake;
  customTransport = Boolean(fake);
};

/**
 * Sends a plain-text e-mail.
 * @param {{to: string, subject: string, text: string}} message
 * @returns {Promise<boolean>} true when sent, false when e-mail is switched off
 * @throws when the SMTP server refuses the message
 */
const sendMail = async ({ to, subject, text }) => {
  if (!isMailEnabled()) return false;
  await getTransport().sendMail({ from: process.env.MAIL_FROM || 'library@localhost', to, subject, text });
  return true;
};

module.exports = { isMailEnabled, setTransport, sendMail };
