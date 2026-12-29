/**
 * Entry point: loads environment variables, starts the server
 * and shuts it down gracefully.
 */
// .env is loaded BEFORE app.js, which reads process.env
require('dotenv').config({ quiet: true });

const app = require('./app');
const { getJwtSecret } = require('./services/authService');
const { startReminderJob } = require('./services/scheduler');

// Fail fast: without a valid JWT_SECRET the server refuses to start
try {
  getJwtSecret();
} catch (error) {
  console.error(error.message);
  console.error(
    'Generate one with: node -e "console.log(require(\'node:crypto\').randomBytes(32).toString(\'base64url\'))"'
  );
  process.exit(1);
}

const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, (err) => {
  if (err) throw err; // for example EADDRINUSE: port already in use
  console.log(`Library API running on http://localhost:${PORT}`);
});

const reminderJob = startReminderJob();

// Graceful shutdown: stop accepting connections, let in-flight requests finish
const shutdown = () => {
  console.log('Shutting down...');
  if (reminderJob) reminderJob.stop();
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
