/**
 * Express application: middleware and routes, WITHOUT app.listen (see server.js).
 * Keeping it separate lets Supertest call the app without opening a port.
 */
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const { notFound, errorHandler } = require('./middleware/errors');
require('./data/store'); // prepares DATA_DIR at startup
const booksRouter = require('./routes/books');
const authRouter = require('./routes/auth');
const librarianRouter = require('./routes/librarian');
const reservationsRouter = require('./routes/reservations');
const meRouter = require('./routes/me');

const app = express();

// One or more allowed origins, separated by commas
const CORS_ORIGIN = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim());

// Order matters: security and CORS before the routes
app.use(helmet()); // security HTTP headers
app.use(cors({ origin: CORS_ORIGIN })); // only the frontend origins
app.use(compression()); // gzip responses
app.use(express.json({ limit: '100kb' })); // JSON body -> req.body, with a size limit
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}

// GET /api/health - server status check
app.get('/api/health', (req, res) => {
  res.json({ success: true, status: 'ok', uptime: process.uptime() });
});

// Routes
app.use('/api/books', booksRouter);
app.use('/api/auth', authRouter);
app.use('/api/librarian', librarianRouter);
app.use('/api/reservations', reservationsRouter);
app.use('/api/me', meRouter);

// 404 and errors - always last
app.use(notFound);
app.use(errorHandler);

module.exports = app;
