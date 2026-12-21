/**
 * Entry point: loads environment variables, starts the server
 * and shuts it down gracefully.
 */
// .env is loaded BEFORE app.js, which reads process.env
require('dotenv').config({ quiet: true });

const app = require('./app');

const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, (err) => {
  if (err) throw err; // for example EADDRINUSE: port already in use
  console.log(`Library API running on http://localhost:${PORT}`);
});

// Graceful shutdown: stop accepting connections, let in-flight requests finish
const shutdown = () => {
  console.log('Shutting down...');
  server.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
