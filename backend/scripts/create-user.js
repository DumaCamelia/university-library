/**
 * Creates (or updates) a student or librarian account in users.json.
 *
 * Usage:  npm run create-user -- <student|librarian> <email> ["Display name"]
 * Example: npm run create-user -- librarian bob@university.edu "Bob Librarian"
 *
 * The password is typed twice and does NOT appear on screen, so it stays out of the
 * terminal history. Running it again for the same e-mail updates the account.
 *
 * npm run create-user -- --print-hash   prints only a bcrypt hash and saves nothing: it is what the
 * production variable LIBRARIAN_PASSWORD_HASH needs (a clear password never goes in a settings page).
 */
require('dotenv').config({ quiet: true }); // DATA_DIR from .env, read BEFORE the data layer loads

const bcrypt = require('bcryptjs');
const { BCRYPT_COST } = require('../services/authService');
const { connectStorage } = require('../data/connect');
const { ROLES, isValidEmail, validatePassword, saveUser } = require('../services/userService');

/**
 * Reads a line from the keyboard WITHOUT showing it (each character appears as *).
 * The terminal goes into "raw mode": every key arrives immediately, before Enter.
 */
const readHiddenLine = () =>
  new Promise((resolve) => {
    const { stdin, stdout } = process;
    let value = '';

    const finish = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      stdout.write('\n');
      resolve(value);
    };

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish(); // Enter
        if (ch === '\u0003') {
          // Ctrl+C - give up
          stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') {
          // Backspace - delete the last character (by code points, so accents work)
          if (value) {
            value = [...value].slice(0, -1).join('');
            stdout.write('\b \b');
          }
          continue;
        }
        if (ch < ' ') continue; // other control keys (arrows, Tab) are ignored
        value += ch;
        stdout.write('*');
      }
    };

    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.resume();
  });

// Redirected input (for example in tests: printf 'password\npassword\n' | npm run create-user ...)
let pipedLines = null;
const readPipedLine = async () => {
  if (!pipedLines) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    pipedLines = Buffer.concat(chunks).toString('utf8').split(/\r?\n/);
  }
  return pipedLines.shift() ?? '';
};

const ask = async (question) => {
  process.stdout.write(question);
  return process.stdin.isTTY ? readHiddenLine() : readPipedLine();
};

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

/** --print-hash: asks for the password and prints its bcrypt hash; nothing is saved. */
const printHash = async () => {
  const password = await ask('Password (at least 15 characters): ');
  const problem = validatePassword(password);
  if (problem) fail(problem);
  if ((await ask('Confirm the password: ')) !== password) fail('The passwords do not match.');
  console.log(await bcrypt.hash(password, BCRYPT_COST));
};

const main = async () => {
  if (process.argv[2] === '--print-hash') return printHash();
  const [role, emailArg, nameArg] = process.argv.slice(2);
  const email = emailArg?.trim().toLowerCase();

  if (!ROLES.includes(role) || !email || !isValidEmail(email)) {
    fail('Usage: npm run create-user -- <student|librarian> <email> ["Display name"]');
  }
  const name = nameArg?.trim() || (role === 'librarian' ? 'Librarian' : 'Student');

  const password = await ask(`Password for ${email} (at least 15 characters): `);
  const problem = validatePassword(password);
  if (problem) fail(problem);
  if ((await ask('Confirm the password: ')) !== password) fail('The passwords do not match.');

  const storage = await connectStorage(); // MongoDB when MONGODB_URI is set
  const { user, created } = await saveUser({ email, name, role, password });
  await storage.close();
  console.log(`${created ? 'Account created' : 'Account updated'}: ${email} (${role}, id ${user.id}).`);
};

main().catch((error) => {
  console.error('Error:', error.message);
  process.exit(1);
});
