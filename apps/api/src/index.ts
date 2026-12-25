import http from 'node:http';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { app } from './app.js';
import { env } from './config/env.js';
import { inMemoryStore, seedData } from './storage.js';
import { canAccessConversation, getConversationById } from './modules/conversations/conversation.service.js';
import { closePersistence, connectPersistence, isMongoConnected, persistStore } from './persistence/mongo.js';
import { tokenDenylist } from './modules/auth/tokenDenylist.js';
import { logger } from './utils/logger.js';

const mongoEnabled = await connectPersistence();
await seedData();
await persistStore();

const server = http.createServer(app);
const allowedOrigins = env.clientUrl.split(',').map((origin) => origin.trim()).filter(Boolean);
const io = new Server(server, {
  cors: { origin: allowedOrigins, credentials: true },
  maxHttpBufferSize: 64 * 1024 // 64KB max buffer to prevent payload DOS
});
app.set('io', io);

// Socket authentication & revocation middleware
io.use((socket, next) => {
  const token = socket.handshake.auth.token ?? socket.handshake.headers.authorization;
  if (!token) return next(new Error('Authentication required'));
  const bearer = typeof token === 'string' && token.startsWith('Bearer ') ? token.slice(7) : (token as string);

  if (tokenDenylist.isRevoked(bearer)) {
    return next(new Error('Token has been revoked'));
  }

  try {
    const payload = jwt.verify(bearer, env.jwtSecret) as { userId: string; role: 'CUSTOMER' | 'AGENT' | 'ADMIN' };
    const user = inMemoryStore.users.find((entry) => entry.id === payload.userId && entry.role === payload.role);
    if (!user) return next(new Error('Invalid token'));
    socket.data.user = { id: user.id, role: user.role };
    return next();
  } catch {
    return next(new Error('Invalid or expired token'));
  }
});

io.on('connection', (socket) => {
  const identity = socket.data.user as { id: string; role: 'CUSTOMER' | 'AGENT' | 'ADMIN' };

  // Socket rate-limiting bucket
  const eventTimestamps: number[] = [];
  const isRateLimited = (maxEvents = 10, windowMs = 3000) => {
    const now = Date.now();
    while (eventTimestamps.length > 0 && eventTimestamps[0] < now - windowMs) {
      eventTimestamps.shift();
    }
    if (eventTimestamps.length >= maxEvents) {
      return true;
    }
    eventTimestamps.push(now);
    return false;
  };

  if (identity.role === 'AGENT') {
    inMemoryStore.connectedAgentIds.add(identity.id);
    socket.join('agents');
    socket.join(`agent:${identity.id}`);
    io.to('agents').emit('agent-status', { agentId: identity.id, online: true });
  }
  if (identity.role === 'ADMIN') {
    socket.join('agents');
    socket.join(`agent:${identity.id}`);
  }

  socket.on('join-conversation', (payload: unknown, ack?: (result: unknown) => void) => {
    if (isRateLimited(15, 3000)) {
      return ack?.({ error: 'Too many requests' });
    }
    const parsed = z.object({ conversationId: z.string().min(1).max(100) }).safeParse(payload);
    if (!parsed.success) return ack?.({ error: 'Invalid conversation id' });
    const conversation = getConversationById(parsed.data.conversationId);
    if (!conversation) return ack?.({ error: 'Conversation not found' });
    if (!canAccessConversation(identity, conversation)) return ack?.({ error: 'Conversation access denied' });
    socket.join(conversation.id);
    ack?.({ conversationId: conversation.id });
  });

  socket.on('typing', (payload: unknown) => {
    if (isRateLimited(20, 3000)) return; // silently drop excessive typing events
    const parsed = z.object({ conversationId: z.string().min(1).max(100), isTyping: z.boolean() }).safeParse(payload);
    if (!parsed.success) return;
    const conversation = getConversationById(parsed.data.conversationId);
    if (!conversation) return;
    if (!canAccessConversation(identity, conversation)) return;
    socket.to(conversation.id).emit('typing', { userId: identity.id, role: identity.role, isTyping: parsed.data.isTyping });
  });

  // WebRTC Peer Voice Call Signaling
  socket.on('voice-call-offer', (payload: unknown) => {
    if (isRateLimited(15, 3000)) return;
    const parsed = z.object({ conversationId: z.string().min(1).max(100), offer: z.unknown() }).safeParse(payload);
    if (!parsed.success) return;
    const conversation = getConversationById(parsed.data.conversationId);
    if (!conversation || !canAccessConversation(identity, conversation)) return;
    socket.to(conversation.id).emit('voice-call-offer', {
      fromRole: identity.role,
      fromId: identity.id,
      conversationId: conversation.id,
      offer: parsed.data.offer
    });
  });

  socket.on('voice-call-answer', (payload: unknown) => {
    if (isRateLimited(15, 3000)) return;
    const parsed = z.object({ conversationId: z.string().min(1).max(100), answer: z.unknown() }).safeParse(payload);
    if (!parsed.success) return;
    const conversation = getConversationById(parsed.data.conversationId);
    if (!conversation || !canAccessConversation(identity, conversation)) return;
    socket.to(conversation.id).emit('voice-call-answer', {
      fromRole: identity.role,
      fromId: identity.id,
      conversationId: conversation.id,
      answer: parsed.data.answer
    });
  });

  socket.on('ice-candidate', (payload: unknown) => {
    if (isRateLimited(30, 3000)) return;
    const parsed = z.object({ conversationId: z.string().min(1).max(100), candidate: z.unknown() }).safeParse(payload);
    if (!parsed.success) return;
    const conversation = getConversationById(parsed.data.conversationId);
    if (!conversation || !canAccessConversation(identity, conversation)) return;
    socket.to(conversation.id).emit('ice-candidate', {
      fromRole: identity.role,
      fromId: identity.id,
      conversationId: conversation.id,
      candidate: parsed.data.candidate
    });
  });

  socket.on('voice-call-ended', (payload: unknown) => {
    const parsed = z.object({ conversationId: z.string().min(1).max(100) }).safeParse(payload);
    if (!parsed.success) return;
    const conversation = getConversationById(parsed.data.conversationId);
    if (!conversation || !canAccessConversation(identity, conversation)) return;
    socket.to(conversation.id).emit('voice-call-ended', {
      fromRole: identity.role,
      fromId: identity.id,
      conversationId: conversation.id
    });
  });

  socket.on('send-message', (ack?: (result: unknown) => void) => {
    ack?.({ error: 'Send messages through the authenticated REST endpoint so they are validated and persisted.' });
  });

  socket.on('disconnect', () => {
    if (identity.role === 'AGENT') {
      const stillConnected = [...io.sockets.sockets.values()].some(
        (client) => client.id !== socket.id && (client.data.user as { id?: string } | undefined)?.id === identity.id
      );
      if (!stillConnected) {
        inMemoryStore.connectedAgentIds.delete(identity.id);
        io.to('agents').emit('agent-status', { agentId: identity.id, online: false });
      }
    }
  });
});

server.listen(env.port, () => {
  logger.info(`QAssistly API listening on port ${env.port}`, {
    port: env.port,
    persistence: mongoEnabled && isMongoConnected() ? 'MongoDB' : 'In-Memory',
    nodeEnv: env.nodeEnv
  });
});

let shuttingDown = false;

function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`[server] ${signal} received; starting bounded graceful shutdown`);

  // Force exit safety timeout (5 seconds maximum)
  const forceExit = setTimeout(() => {
    logger.error('[server] Graceful shutdown timed out after 5000ms; forcing exit');
    process.exit(1);
  }, 5000);
  forceExit.unref();

  // 1. Stop accepting new connections
  server.close(() => {
    logger.info('[server] HTTP listener closed');
  });

  // 2. Close active socket connections
  io.close(() => {
    logger.info('[server] Socket.IO listener closed');
  });

  // 3. Flush persistence writes and close DB connection
  void closePersistence()
    .then(() => {
      logger.info('[server] Persistence flushed and closed successfully');
      clearTimeout(forceExit);
      process.exit(exitCode);
    })
    .catch((error: unknown) => {
      const errorMsg = error instanceof Error ? error.message : String(error);
      logger.error(`[server] Final persistence write failed: ${errorMsg}`);
      clearTimeout(forceExit);
      process.exit(1);
    });
}

// Process-level error handling
process.on('unhandledRejection', (reason) => {
  logger.error('[process] Unhandled Promise Rejection', reason);
});

process.on('uncaughtException', (err) => {
  logger.error('[process] Fatal Uncaught Exception', err);
  shutdown('UNCAUGHT_EXCEPTION', 1);
});

process.once('SIGINT', () => shutdown('SIGINT', 0));
process.once('SIGTERM', () => shutdown('SIGTERM', 0));
