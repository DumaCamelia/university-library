/**
 * Chooses the storage at startup: MongoDB when MONGODB_URI is set, JSON files otherwise.
 * server.js and the scripts call it BEFORE they load the rest of the application.
 */
const store = require('./store');
const { createMongoAdapter } = require('./mongoAdapter');

/**
 * @returns {Promise<{mode: 'mongodb'|'json', close: () => Promise<void>}>}
 *   close() waits until every write reached the database, then disconnects
 */
const connectStorage = async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) return { mode: 'json', close: async () => {} };

  const adapter = await createMongoAdapter(uri);
  await store.useAdapter(adapter);
  return {
    mode: 'mongodb',
    close: async () => {
      try {
        await store.flush();
      } finally {
        await adapter.close();
      }
    },
  };
};

module.exports = { connectStorage };
