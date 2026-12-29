import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { COLLECTIONS, createMongoAdapter } = require('../data/mongoAdapter.js');

/** A fake "mongoose" that records what the adapter asks for. */
const createFakeMongoose = (rows = []) => {
  const calls = { connect: [], bulkWrite: [], find: [], models: [] };
  const query = { sort: (order) => { calls.sort = order; return query; }, lean: async () => rows };
  class Schema {
    constructor(definition, options) {
      this.definition = definition;
      this.options = options;
    }
  }
  const mongoose = {
    Schema,
    models: {},
    connect: vi.fn(async (...args) => calls.connect.push(args)),
    disconnect: vi.fn(async () => {}),
    model: (name, schema) => {
      calls.models.push({ name, schema });
      const model = { find: (...args) => { calls.find.push([name, ...args]); return query; }, bulkWrite: vi.fn(async (...args) => calls.bulkWrite.push([name, ...args])) };
      mongoose.models[name] = model;
      return model;
    },
  };
  return { mongoose, calls };
};

describe('the MongoDB adapter (with a fake mongoose)', () => {
  it('connects with the given address and makes one model per collection', async () => {
    const { mongoose, calls } = createFakeMongoose();
    await createMongoAdapter('mongodb://example/library', mongoose);
    expect(calls.connect[0][0]).toBe('mongodb://example/library');
    expect(calls.models.map((item) => item.name)).toEqual(COLLECTIONS);
    const { schema } = calls.models[0];
    expect(schema.options).toMatchObject({ strict: false, versionKey: false, collection: 'users' });
    expect(schema.definition.id).toMatchObject({ type: Number, required: true, unique: true });
  });

  it('loads a collection ordered by id, without the MongoDB _id', async () => {
    const { mongoose, calls } = createFakeMongoose([{ id: 1 }, { id: 2 }]);
    const adapter = await createMongoAdapter('mongodb://x', mongoose);
    expect(await adapter.load('books')).toEqual([{ id: 1 }, { id: 2 }]);
    expect(calls.find[0]).toEqual(['books', {}, { _id: 0 }]);
    expect(calls.sort).toEqual({ id: 1 });
  });

  it('saves upserts as replaceOne and deletions as deleteOne, in one ordered bulk write', async () => {
    const { mongoose, calls } = createFakeMongoose();
    const adapter = await createMongoAdapter('mongodb://x', mongoose);
    await adapter.save('loans', { upserts: [{ id: 3, userId: 2 }], deletedIds: [1] });
    expect(calls.bulkWrite[0]).toEqual([
      'loans',
      [
        { replaceOne: { filter: { id: 3 }, replacement: { id: 3, userId: 2 }, upsert: true } },
        { deleteOne: { filter: { id: 1 } } },
      ],
      { ordered: true },
    ]);
  });

  it('does not call the database when there is nothing to save', async () => {
    const { mongoose, calls } = createFakeMongoose();
    const adapter = await createMongoAdapter('mongodb://x', mongoose);
    await adapter.save('loans', { upserts: [], deletedIds: [] });
    expect(calls.bulkWrite).toEqual([]);
  });

  it('refuses an unknown collection and can disconnect', async () => {
    const { mongoose } = createFakeMongoose();
    const adapter = await createMongoAdapter('mongodb://x', mongoose);
    await expect(adapter.load('cats')).rejects.toThrow(/Unknown collection/);
    await adapter.close();
    expect(mongoose.disconnect).toHaveBeenCalled();
  });
});
