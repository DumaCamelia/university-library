/**
 * Copies the JSON files (DATA_DIR) into MongoDB (MONGODB_URI).
 *
 * Usage: npm run migrate-to-mongo
 *
 * Safe to repeat: items are matched by id and replaced, nothing is deleted from the database.
 * The JSON files stay as they are.
 */
require('dotenv').config({ quiet: true });

const fs = require('fs');
const path = require('path');
const { COLLECTIONS, createMongoAdapter } = require('../data/mongoAdapter');

const main = async () => {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI first (see .env.example)');
  const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(__dirname, '../data');
  const adapter = await createMongoAdapter(process.env.MONGODB_URI);
  try {
    for (const name of COLLECTIONS) {
      const file = path.join(dataDir, `${name}.json`);
      const items = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8'))[name] : [];
      await adapter.save(name, { upserts: items, deletedIds: [] });
      console.log(`${name}: ${items.length} item(s) copied`);
    }
  } finally {
    await adapter.close();
  }
};

main().catch((error) => {
  console.error('Error:', error.message);
  process.exit(1);
});
