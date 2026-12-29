/**
 * Entry point: loads environment variables, chooses the storage (JSON files or MongoDB),
 * starts the server and shuts it down gracefully.
 */
// .env is loaded BEFORE app.js, which reads process.env
require('dotenv').config({ quiet: true });

const { getJwtSecret } = require('./services/authService');
const { connectStorage } = require('./data/connect');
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

const start = async () => {
  // The storage must be ready BEFORE app.js is loaded: app.js already reads the data at startup
  const storage = await connectStorage();
  console.log(`Storage: ${storage.mode === 'mongodb' ? 'MongoDB' : 'JSON files'}`);
  const app = require('./app');

  const server = app.listen(PORT, (err) => {
    if (err) throw err; // for example EADDRINUSE: port already in use
    console.log(`Library API running on http://localhost:${PORT}`);
  });

  const reminderJob = startReminderJob();

  // Graceful shutdown: stop accepting connections, let in-flight requests finish,
  // save the last writes to the database
  const shutdown = () => {
    console.log('Shutting down...');
    if (reminderJob) reminderJob.stop();
    server.close(() => storage.close().finally(() => process.exit(0)));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
};

start().catch((error) => {
  console.error('Startup failed:', error.message);
  process.exit(1);
});
