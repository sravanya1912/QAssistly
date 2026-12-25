import mongoose, { Schema } from 'mongoose';
import { env } from '../config/env.js';
import { inMemoryStore } from '../storage.js';
import type { ConversationRecord, FeedbackRecord, KnowledgeArticleRecord, MessageRecord, UserRecord } from '../types.js';
import { logger } from '../utils/logger.js';

const recordSchema = new Schema({
  id: { type: String, required: true, unique: true, index: true },
  email: { type: String, index: true },
  role: { type: String, index: true }
}, { strict: false, versionKey: false });
const userModel = mongoose.models.QAssistlyUser ?? mongoose.model('QAssistlyUser', recordSchema, 'users');

const conversationSchema = new Schema({
  id: { type: String, required: true, unique: true },
  customerId: { type: String, required: true, index: true },
  status: { type: String, required: true, index: true },
  assignedAgentId: { type: String, index: true },
  priority: { type: String, index: true },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true }
}, { strict: false, versionKey: false });
conversationSchema.index({ status: 1, assignedAgentId: 1 });
conversationSchema.index({ customerId: 1, updatedAt: -1 });
conversationSchema.index({ status: 1, priority: 1, createdAt: 1 });
const conversationModel = mongoose.models.QAssistlyConversation ?? mongoose.model('QAssistlyConversation', conversationSchema, 'conversations');

const messageSchema = new Schema({
  id: { type: String, required: true, unique: true },
  conversationId: { type: String, required: true, index: true },
  senderType: { type: String, required: true },
  createdAt: { type: String, required: true }
}, { strict: false, versionKey: false });
messageSchema.index({ conversationId: 1, createdAt: 1 });
const messageModel = mongoose.models.QAssistlyMessage ?? mongoose.model('QAssistlyMessage', messageSchema, 'messages');

const articleSchema = new Schema({
  id: { type: String, required: true, unique: true },
  status: { type: String, required: true, index: true },
  title: { type: String, required: true },
  keywords: { type: [String], default: [] }
}, { strict: false, versionKey: false });
articleSchema.index({ status: 1, title: 1 });
const articleModel = mongoose.models.QAssistlyKnowledge ?? mongoose.model('QAssistlyKnowledge', articleSchema, 'knowledge_articles');

const feedbackSchema = new Schema({
  id: { type: String, required: true, unique: true },
  conversationId: { type: String, required: true, unique: true, index: true },
  customerId: { type: String, required: true, index: true }
}, { strict: false, versionKey: false });
const feedbackModel = mongoose.models.QAssistlyFeedback ?? mongoose.model('QAssistlyFeedback', feedbackSchema, 'feedback');

let connected = false;
let pendingWrite = Promise.resolve();

// Last state of each record known to be in MongoDB, so only changed records are written.
const savedState = new WeakMap<object, string>();

function markSaved(items: object[]) {
  for (const item of items) savedState.set(item, JSON.stringify(item));
}

// Setup connection lifecycle listeners
mongoose.connection.on('connected', () => {
  connected = true;
  logger.info('[mongo] Connected to database');
});

mongoose.connection.on('error', (err) => {
  logger.error('[mongo] Database connection error', err);
});

mongoose.connection.on('disconnected', () => {
  connected = false;
  logger.warn('[mongo] Database disconnected');
});

mongoose.connection.on('reconnected', () => {
  connected = true;
  logger.info('[mongo] Database reconnected');
});

export async function connectPersistence() {
  if (!env.mongoUri) return false;
  try {
    await mongoose.connect(env.mongoUri, {
      maxPoolSize: 20,
      minPoolSize: 5,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
      connectTimeoutMS: 10000
    });
    const [users, conversations, messages, knowledge, feedback] = await Promise.all([
      userModel.find().lean(),
      conversationModel.find().lean(),
      messageModel.find().lean(),
      articleModel.find().lean(),
      feedbackModel.find().lean()
    ]);
    inMemoryStore.users.push(...users.map(({ _id: _id, ...record }) => record as UserRecord));
    inMemoryStore.conversations.push(...conversations.map(({ _id: _id, ...record }) => record as ConversationRecord));
    inMemoryStore.messages.push(...messages.map(({ _id: _id, ...record }) => record as MessageRecord));
    inMemoryStore.knowledge.push(...knowledge.map(({ _id: _id, ...record }) => record as KnowledgeArticleRecord));
    inMemoryStore.feedback.push(...feedback.map(({ _id: _id, ...record }) => record as FeedbackRecord));
    markSaved([
      ...inMemoryStore.users,
      ...inMemoryStore.conversations,
      ...inMemoryStore.messages,
      ...inMemoryStore.knowledge,
      ...inMemoryStore.feedback
    ]);
    connected = true;
    return true;
  } catch (error) {
    logger.error('[mongo] Connection initialization failed', error);
    connected = false;
    // A configured database must be reachable: never accept data that would be lost on restart.
    throw error;
  }
}

async function upsertRecords<T extends { id: string }>(model: mongoose.Model<unknown>, items: T[]) {
  const changed = items.flatMap((item) => {
    const state = JSON.stringify(item);
    return savedState.get(item) === state ? [] : [{ item, state, copy: JSON.parse(state) as T }];
  });
  if (!changed.length) return;
  await model.bulkWrite(changed.map(({ copy }) => ({
    updateOne: { filter: { id: copy.id }, update: { $set: copy }, upsert: true }
  })), { ordered: false });
  // Marked only after a successful write, so failed records are retried next time.
  for (const { item, state } of changed) savedState.set(item, state);
}

export async function persistConversationRecord(record: ConversationRecord) {
  if (!connected) return;
  await conversationModel.updateOne({ id: record.id }, { $set: { ...record } }, { upsert: true });
}

export async function persistMessageRecord(record: MessageRecord) {
  if (!connected) return;
  await messageModel.updateOne({ id: record.id }, { $set: { ...record } }, { upsert: true });
}

export async function persistUserRecord(record: UserRecord) {
  if (!connected) return;
  await userModel.updateOne({ id: record.id }, { $set: { ...record } }, { upsert: true });
}

export async function persistKnowledgeRecord(record: KnowledgeArticleRecord) {
  if (!connected) return;
  await articleModel.updateOne({ id: record.id }, { $set: { ...record } }, { upsert: true });
}

export async function persistFeedbackRecord(record: FeedbackRecord) {
  if (!connected) return;
  await feedbackModel.updateOne({ id: record.id }, { $set: { ...record } }, { upsert: true });
}

export async function atomicAssignConversationInMongo(conversationId: string, agentId: string) {
  if (!connected) return null;
  const now = new Date().toISOString();
  const updated = await conversationModel.findOneAndUpdate(
    { id: conversationId, status: 'WAITING_FOR_AGENT', assignedAgentId: null },
    { $set: { status: 'AGENT_ACTIVE', assignedAgentId: agentId, assignedAt: now, updatedAt: now } },
    { new: true, lean: true }
  );
  return updated as ConversationRecord | null;
}

export function persistStore() {
  if (!connected) return Promise.resolve();
  pendingWrite = pendingWrite.catch(() => undefined).then(async () => {
    await Promise.all([
      upsertRecords(userModel, inMemoryStore.users),
      upsertRecords(conversationModel, inMemoryStore.conversations),
      upsertRecords(messageModel, inMemoryStore.messages),
      upsertRecords(articleModel, inMemoryStore.knowledge),
      upsertRecords(feedbackModel, inMemoryStore.feedback)
    ]);
  });
  return pendingWrite;
}

export async function closePersistence() {
  try {
    await persistStore();
  } catch (error) {
    logger.error('[mongo] Error during final persistence write', error);
    throw error;
  } finally {
    if (connected || mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
      connected = false;
      logger.info('[mongo] Database connection closed cleanly');
    }
  }
}

export function isMongoConnected() {
  return connected && mongoose.connection.readyState === 1;
}

export function getDatabaseStats() {
  return {
    connected: isMongoConnected(),
    readyState: mongoose.connection.readyState,
    configured: Boolean(env.mongoUri),
    userCount: inMemoryStore.users.length,
    conversationCount: inMemoryStore.conversations.length,
    messageCount: inMemoryStore.messages.length
  };
}
