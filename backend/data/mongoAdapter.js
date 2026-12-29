/**
 * MongoDB storage (Mongoose) for the data layer.
 *
 * Every collection (users, books, copies, loans, reservations) is a MongoDB collection of
 * documents that have a numeric "id", exactly like the items of the JSON files, so the services
 * do not change. The adapter only knows how to load a whole collection and how to save the
 * difference between two versions of it.
 *
 * Mongoose is loaded only when MongoDB is used, so the JSON mode needs no connection.
 */
const COLLECTIONS = ['users', 'books', 'copies', 'loans', 'reservations'];

/**
 * Connects to MongoDB and returns the adapter used by data/store.js.
 * @param {string} uri the MONGODB_URI connection string
 * @param {object} [mongoose] a mongoose instance (tests pass a fake)
 * @returns {Promise<{load: Function, save: Function, close: Function}>}
 */
const createMongoAdapter = async (uri, mongoose = require('mongoose')) => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });

  // strict: false = the documents keep exactly the fields the services write
  const models = Object.fromEntries(
    COLLECTIONS.map((name) => {
      const schema = new mongoose.Schema({ id: { type: Number, required: true, unique: true } }, { strict: false, versionKey: false, collection: name });
      return [name, mongoose.models[name] ?? mongoose.model(name, schema)];
    })
  );

  const modelFor = (name) => {
    if (!models[name]) throw new Error(`Unknown collection: ${name}`);
    return models[name];
  };

  return {
    /** All the items of a collection, ordered by id (without the MongoDB _id). */
    load: async (name) => modelFor(name).find({}, { _id: 0 }).sort({ id: 1 }).lean(),

    /** Saves one change set: items to insert or replace, and ids to delete. */
    save: async (name, { upserts, deletedIds }) => {
      const operations = [
        ...upserts.map((item) => ({ replaceOne: { filter: { id: item.id }, replacement: item, upsert: true } })),
        ...deletedIds.map((id) => ({ deleteOne: { filter: { id } } })),
      ];
      if (operations.length > 0) await modelFor(name).bulkWrite(operations, { ordered: true });
    },

    close: () => mongoose.disconnect(),
  };
};

module.exports = { COLLECTIONS, createMongoAdapter };
