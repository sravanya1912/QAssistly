import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { AppError, errorHandler } from './middleware/errorHandler.js';
import { authRoutes } from './modules/auth/auth.controller.js';
import { conversationRoutes } from './modules/conversations/conversation.controller.js';
import { knowledgeRoutes } from './modules/knowledge/knowledge.controller.js';
import { aiRoutes } from './modules/ai/ai.controller.js';
import { adminRoutes } from './modules/admin/admin.controller.js';
import { voiceRoutes } from './modules/voice/voice.controller.js';
import { requireAuth, type AuthenticatedRequest } from './middleware/auth.js';
import { isMongoConnected, getDatabaseStats } from './persistence/mongo.js';
import { persistMutationResponse } from './middleware/persistMutationResponse.js';
import { requestTimeout } from './middleware/requestTimeout.js';
import { requestLogger } from './middleware/requestLogger.js';
import { aiCircuitBreaker } from './modules/ai/circuitBreaker.js';
import { aiDiagnostics } from './modules/ai/ai.diagnostics.js';

export const app = express();
const allowedOrigins = env.clientUrl.split(',').map((origin) => origin.trim()).filter(Boolean);

app.use(requestLogger);
app.use(requestTimeout(15000));
app.use(cors({ origin: allowedOrigins, credentials: true }));

// Production security response headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'microphone=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  next();
});

app.use(express.json({ limit: '32kb' }));
app.use(express.urlencoded({ extended: true, limit: '32kb' }));
app.use(persistMutationResponse);

// Rate limiters
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));
app.use('/api/conversations', rateLimit({ windowMs: 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false }));

// Liveness check (instant ping)
app.get('/api/live', (_req, res) => {
  res.json({
    status: 'alive',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime())
  });
});

// Standard health endpoint
app.get('/api/health', (_req, res) => {
  const diag = aiDiagnostics.getReport();
  res.json({
    ok: true,
    environment: env.nodeEnv,
    aiMode: env.aiProvider === 'openai-compatible' && env.llmApiKey ? 'configured-provider-with-local-fallback' : 'deterministic-local',
    aiConnectivity: diag.connectivity,
    activeModel: diag.activeModel,
    databaseMode: isMongoConnected() ? 'mongodb' : 'in-memory-demo',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

// Production readiness check
app.get('/api/ready', (_req, res) => {
  const dbStats = getDatabaseStats();
  const cbStatus = aiCircuitBreaker.getStatus();
  const diag = aiDiagnostics.getReport();
  const memUsage = process.memoryUsage();

  // If MongoDB is configured but disconnected, mark not ready
  const isDbReady = !env.mongoUri || dbStats.connected;
  const isCircuitHealthy = cbStatus.state !== 'OPEN';
  const ready = isDbReady;

  const payload = {
    ready,
    status: ready ? 'ready' : 'degraded',
    checks: {
      database: {
        configured: Boolean(env.mongoUri),
        connected: dbStats.connected,
        status: isDbReady ? 'healthy' : 'disconnected'
      },
      aiCircuitBreaker: {
        state: cbStatus.state,
        healthy: isCircuitHealthy,
        consecutiveFailures: cbStatus.consecutiveFailures
      },
      aiProvider: {
        configured: env.aiProvider === 'openai-compatible' && Boolean(env.llmApiKey),
        activeProvider: diag.activeProvider,
        activeModel: diag.activeModel,
        connectivity: diag.connectivity,
        lastSuccessfulRequestAt: diag.lastSuccessfulRequestAt,
        lastFallbackUsed: diag.lastFallbackUsed
      },
      memory: {
        rssMb: Math.round(memUsage.rss / 1024 / 1024),
        heapUsedMb: Math.round(memUsage.heapUsed / 1024 / 1024)
      }
    },
    timestamp: new Date().toISOString()
  };

  res.status(ready ? 200 : 503).json(payload);
});

app.get('/api/openapi.json', (_req, res) => {
  res.json({
    openapi: '3.1.0',
    info: { title: 'QAssistly API', version: '1.0.0', description: 'Demo support API. Authentication uses Bearer JWTs.' },
    servers: [{ url: `http://localhost:${env.port}` }],
    paths: {
      '/api/auth/register': { post: { summary: 'Register a customer account' } },
      '/api/auth/login': { post: { summary: 'Authenticate and return a JWT' } },
      '/api/auth/me': { get: { summary: 'Return the authenticated user' } },
      '/api/auth/logout': { post: { summary: 'Revoke authenticated session and logout' } },
      '/api/conversations': { get: { summary: 'List the current customer’s conversations' }, post: { summary: 'Create a conversation' } },
      '/api/conversations/{id}/messages': { get: { summary: 'List authorized conversation messages' }, post: { summary: 'Send a message and receive a grounded demo reply' } },
      '/api/conversations/{id}/handoff': { post: { summary: 'Request human support' } },
      '/api/conversations/{id}/accept': { post: { summary: 'Accept a waiting conversation as an agent' } },
      '/api/conversations/{id}/status': { patch: { summary: 'Resolve or close an assigned conversation' } },
      '/api/agent/conversations': { get: { summary: 'List the agent queue and assigned conversations' } },
      '/api/admin/analytics': { get: { summary: 'Get computed admin metrics' } },
      '/api/admin/conversations': { get: { summary: 'Search and filter permitted conversation records' } },
      '/api/knowledge/search': { get: { summary: 'Search published knowledge articles' } },
      '/api/health': { get: { summary: 'Service health check' } },
      '/api/live': { get: { summary: 'Liveness probe' } },
      '/api/ready': { get: { summary: 'Readiness probe' } }
    },
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } }
  });
});

app.get('/api/demo', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

authRoutes.setup(app);
conversationRoutes.setup(app);
knowledgeRoutes.setup(app);
aiRoutes.setup(app);
adminRoutes.setup(app);
voiceRoutes.setup(app);

// 404 handler
app.use((_req, _res, next) => {
  next(new AppError('Endpoint not found', 404));
});

app.use(errorHandler);
