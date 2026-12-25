import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { inMemoryStore } from '../storage.js';
import { connectPersistence, persistStore } from './mongo.js';

const originalUri = env.mongoUri;

afterEach(() => {
  env.mongoUri = originalUri;
  vi.restoreAllMocks();
});

describe('MongoDB persistence', () => {
  it('fails startup when a configured database is unreachable', async () => {
    env.mongoUri = 'mongodb://unreachable/test';
    vi.spyOn(mongoose, 'connect').mockRejectedValueOnce(new Error('unreachable'));
    await expect(connectPersistence()).rejects.toThrow('unreachable');
  });

  it('writes only changed records and retries failed writes', async () => {
    env.mongoUri = 'mongodb://mocked/test';
    vi.spyOn(mongoose, 'connect').mockResolvedValueOnce(mongoose);
    const models = Object.values(mongoose.models);
    for (const model of models) {
      vi.spyOn(model, 'find').mockReturnValue({ lean: async () => [] } as never);
    }
    const writes = models.map((model) => vi.spyOn(model, 'bulkWrite').mockResolvedValue({} as never));
    const count = () => writes.reduce((sum, write) => sum + write.mock.calls.length, 0);
    await connectPersistence();

    const user = { id: 'u1', name: 'A', email: 'a@example.com' };
    inMemoryStore.users.push(user as never);
    await persistStore();
    expect(count()).toBe(1);

    await persistStore();
    expect(count()).toBe(1);

    user.name = 'B';
    writes.forEach((write) => write.mockRejectedValueOnce(new Error('write failed')));
    await expect(persistStore()).rejects.toThrow('write failed');
    await persistStore();
    expect(count()).toBe(3);
  });
});
