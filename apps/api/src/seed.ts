import { connectPersistence, isMongoConnected, persistStore, closePersistence } from './persistence/mongo.js';
import { seedData } from './storage.js';
import { logger } from './utils/logger.js';

async function runSeed() {
  logger.info('[seed] Starting idempotent seed process...');
  const mongoConnected = await connectPersistence();
  logger.info(`[seed] Persistence mode: ${mongoConnected && isMongoConnected() ? 'MongoDB' : 'In-Memory Store'}`);

  await seedData();
  await persistStore();

  logger.info('[seed] Seeding completed successfully:');
  logger.info('  - Customers: customer1@qassistly.dev, customer2@qassistly.dev, customer@qassistly.dev');
  logger.info('  - Agents:    agent1@qassistly.dev, agent2@qassistly.dev, agent@qassistly.dev');
  logger.info('  - Admin:     admin@qassistly.dev');
  logger.info('  - Password:  DemoOnly123!');

  await closePersistence();
  process.exit(0);
}

runSeed().catch((err) => {
  logger.error('[seed] Fatal error during seed', err);
  process.exit(1);
});
