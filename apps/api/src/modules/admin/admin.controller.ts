import type { Application, NextFunction, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { inMemoryStore } from '../../storage.js';
import { hashPassword, sanitizeUser } from '../auth/auth.service.js';
import { listKnowledgeArticles } from '../knowledge/knowledge.service.js';
import { aiDiagnostics } from '../ai/ai.diagnostics.js';

const optionalDate = z.preprocess((val) => (val === '' ? undefined : val), z.string().date().optional());

const dateRangeSchema = z.object({
  from: optionalDate,
  to: optionalDate
}).refine(({ from, to }) => !from || !to || from <= to, {
  path: ['to'],
  message: '"to" must be on or after "from"'
});

function durationAverage(values: number[]) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0;
}

export const adminController = {
  analytics(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
    const range = dateRangeSchema.parse(req.query);
    const conversations = inMemoryStore.conversations.filter((conversation) => {
      const day = conversation.createdAt.slice(0, 10);
      if (range.from && day < range.from) return false;
      if (range.to && day > range.to) return false;
      return true;
    });
    const conversationIds = new Set(conversations.map((conversation) => conversation.id));
    const feedback = inMemoryStore.feedback.filter((entry) => conversationIds.has(entry.conversationId));
    const resolved = conversations.filter((conversation) => ['RESOLVED', 'CLOSED'].includes(conversation.status));
    const escalated = conversations.filter((conversation) => Boolean(conversation.escalationReason));
    const open = conversations.filter((conversation) => !['RESOLVED', 'CLOSED'].includes(conversation.status));
    const waiting = conversations.filter((conversation) => conversation.status === 'WAITING_FOR_AGENT');
    const humanResolved = resolved.filter((conversation) => Boolean(conversation.assignedAgentId) || Boolean(conversation.escalationReason));
    const aiResolved = resolved.filter((conversation) => !conversation.escalationReason && !conversation.assignedAgentId);
    const firstResponseTimes = conversations.map((conversation) => {
      const firstMessage = inMemoryStore.messages.find((message) => message.conversationId === conversation.id && message.senderType === 'CUSTOMER');
      const firstReply = inMemoryStore.messages.find((message) => message.conversationId === conversation.id && ['AI', 'AGENT'].includes(message.senderType));
      return firstMessage && firstReply ? new Date(firstReply.createdAt).getTime() - new Date(firstMessage.createdAt).getTime() : null;
    }).filter((value): value is number => value !== null);
    const resolutionTimes = resolved.map((conversation) => conversation.resolvedAt ? new Date(conversation.resolvedAt).getTime() - new Date(conversation.createdAt).getTime() : null)
      .filter((value): value is number => value !== null);
    const intents = new Map<string, number>();
    const sentiments = new Map<string, number>();
    for (const conversation of conversations) {
      const intent = conversation.detectedIntent ?? 'UNKNOWN';
      const sentiment = conversation.sentiment ?? 'NEUTRAL';
      intents.set(intent, (intents.get(intent) ?? 0) + 1);
      sentiments.set(sentiment, (sentiments.get(sentiment) ?? 0) + 1);
    }
    const agents = inMemoryStore.users.filter((user) => user.role === 'AGENT').map((agent) => {
      const assigned = conversations.filter((conversation) => conversation.assignedAgentId === agent.id);
      const handled = assigned.filter((conversation) => ['RESOLVED', 'CLOSED'].includes(conversation.status));
      return { id: agent.id, name: agent.name, available: agent.available !== false, online: inMemoryStore.connectedAgentIds.has(agent.id), assigned: assigned.length, resolved: handled.length };
    });
    const dayBuckets = new Map<string, number>();
    for (const conversation of conversations) {
      const day = conversation.createdAt.slice(0, 10);
      dayBuckets.set(day, (dayBuckets.get(day) ?? 0) + 1);
    }

    res.json({
      timezone: 'UTC',
      range: { from: range.from ?? null, to: range.to ?? null },
      formulas: {
        resolutionRate: 'conversations with status RESOLVED or CLOSED divided by conversations in the selected UTC date range',
        escalationRate: 'conversations with an escalation reason divided by conversations in range',
        averageFirstResponseMs: 'mean of (first AI or agent reply time minus first customer message time), excluding conversations missing either timestamp',
        averageResolutionMs: 'mean of (resolvedAt minus createdAt) for resolved or closed conversations that have resolvedAt'
      },
      operations: {
        databaseMode: process.env.MONGODB_URI ? 'mongodb' : 'in-memory-demo',
        aiMode: process.env.AI_PROVIDER === 'openai-compatible' && process.env.LLM_API_KEY ? 'configured-provider-with-local-fallback' : 'deterministic-local',
        providerConfigured: Boolean(process.env.AI_PROVIDER === 'openai-compatible' && process.env.LLM_API_KEY),
        model: process.env.AI_PROVIDER === 'openai-compatible' && process.env.LLM_API_KEY ? (process.env.LLM_MODEL ?? 'gemini-2.0-flash') : null,
        confidenceThreshold: Number(process.env.AI_CONFIDENCE_THRESHOLD ?? 0.5)
      },
      metrics: {
        totalConversations: conversations.length,
        openConversations: open.length,
        waitingForHuman: waiting.length,
        aiResolved: aiResolved.length,
        humanResolved: humanResolved.length,
        escalated: escalated.length,
        resolutionRate: conversations.length ? resolved.length / conversations.length : 0,
        escalationRate: conversations.length ? escalated.length / conversations.length : 0,
        averageFirstResponseMs: durationAverage(firstResponseTimes),
        averageResolutionMs: durationAverage(resolutionTimes),
        averageRating: feedback.length ? feedback.reduce((sum, entry) => sum + entry.rating, 0) / feedback.length : null,
        feedbackCount: feedback.length
      },
      volumeByDay: [...dayBuckets].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count })),
      intentDistribution: [...intents].map(([intent, count]) => ({ intent, count })),
      sentimentDistribution: [...sentiments].map(([sentiment, count]) => ({ sentiment, count })),
      agentPerformance: agents,
      recentConversations: [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 10)
    });
    } catch (error) {
      next(error);
    }
  },

  users(_req: AuthenticatedRequest, res: Response) {
    res.json({ users: inMemoryStore.users.map((user) => ({ ...sanitizeUser(user), available: user.available ?? false, online: inMemoryStore.connectedAgentIds.has(user.id) })) });
  },

  conversations(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const query = z.object({
        q: z.string().trim().max(100).optional(),
        status: z.enum(['AI_ACTIVE', 'WAITING_FOR_AGENT', 'AGENT_ACTIVE', 'RESOLVED', 'CLOSED']).optional(),
        channel: z.enum(['CHAT', 'VOICE']).optional(),
        intent: z.string().trim().max(60).optional(),
        from: optionalDate,
        to: optionalDate,
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(25)
      }).refine(({ from, to }) => !from || !to || from <= to, {
        path: ['to'],
        message: '"to" must be on or after "from"'
      }).parse(req.query);
      let items = [...inMemoryStore.conversations];
      if (query.status) items = items.filter((item) => item.status === query.status);
      if (query.channel) items = items.filter((item) => (item.channel ?? 'CHAT') === query.channel);
      if (query.intent) items = items.filter((item) => item.detectedIntent === query.intent);
      if (query.from) items = items.filter((item) => item.createdAt.slice(0, 10) >= query.from!);
      if (query.to) items = items.filter((item) => item.createdAt.slice(0, 10) <= query.to!);
      if (query.q) {
        const needle = query.q.toLowerCase();
        items = items.filter((item) => {
          const customer = inMemoryStore.users.find((user) => user.id === item.customerId);
          return `${item.title} ${item.category} ${customer?.name ?? ''} ${customer?.email ?? ''}`.toLowerCase().includes(needle);
        });
      }
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const total = items.length;
      const conversations = items.slice((query.page - 1) * query.limit, query.page * query.limit).map((conversation) => ({
        ...conversation,
        customer: (() => {
          const customer = inMemoryStore.users.find((user) => user.id === conversation.customerId);
          return customer ? { id: customer.id, name: customer.name, email: customer.email } : null;
        })()
      }));
      res.json({ conversations, pagination: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) } });
    } catch (error) {
      next(error);
    }
  },

  async createAgent(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const input = z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().email().max(254), password: z.string().min(10).max(128) }).strict().parse(req.body);
      const email = input.email.toLowerCase();
      if (inMemoryStore.users.some((user) => user.email === email)) throw new AppError('An account with this email already exists', 409);
      const now = new Date().toISOString();
      const agent = { id: randomUUID(), name: input.name, email, passwordHash: await hashPassword(input.password), role: 'AGENT' as const, available: true, createdAt: now, updatedAt: now };
      inMemoryStore.users.push(agent);
      res.status(201).json({ user: sanitizeUser(agent) });
    } catch (error) {
      next(error);
    }
  },

  setAvailability(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { available } = z.object({ available: z.boolean() }).strict().parse(req.body);
      const agent = inMemoryStore.users.find((user) => user.id === req.user!.id && user.role === 'AGENT');
      if (!agent) throw new AppError('Agent account not found', 404);
      agent.available = available;
      agent.updatedAt = new Date().toISOString();
      res.json({ available: agent.available });
    } catch (error) {
      next(error);
    }
  },

  knowledge(_req: AuthenticatedRequest, res: Response) {
    res.json({ articles: inMemoryStore.knowledge, publishedCount: listKnowledgeArticles().length });
  },

  updateUserStatus(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { status } = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) }).strict().parse(req.body);
      const userId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const user = inMemoryStore.users.find((entry) => entry.id === userId);
      if (!user) throw new AppError('User not found', 404);
      if (user.role === 'ADMIN' && status === 'SUSPENDED') {
        throw new AppError('Administrator accounts cannot be suspended', 400);
      }
      user.status = status;
      user.updatedAt = new Date().toISOString();
      if (status === 'SUSPENDED' && user.role === 'AGENT') {
        inMemoryStore.connectedAgentIds.delete(user.id);
      }
      res.json({ user: sanitizeUser(user) });
    } catch (error) {
      next(error);
    }
  },

  aiDiagnostics(_req: AuthenticatedRequest, res: Response) {
    res.json({ diagnostics: aiDiagnostics.getReport() });
  },

  async probeAi(_req: AuthenticatedRequest, res: Response) {
    const result = await aiDiagnostics.probeGeminiConnectivity();
    res.json({ result, diagnostics: aiDiagnostics.getReport() });
  }
};

export const adminRoutes = {
  setup(app: Application) {
    app.get('/api/admin/analytics', requireAuth, requireRole('ADMIN'), adminController.analytics);
    app.get('/api/admin/conversations', requireAuth, requireRole('ADMIN'), adminController.conversations);
    app.get('/api/admin/users', requireAuth, requireRole('ADMIN'), adminController.users);
    app.post('/api/admin/agents', requireAuth, requireRole('ADMIN'), adminController.createAgent);
    app.patch('/api/admin/users/:id/status', requireAuth, requireRole('ADMIN'), adminController.updateUserStatus);
    app.get('/api/admin/knowledge', requireAuth, requireRole('ADMIN'), adminController.knowledge);
    app.get('/api/admin/ai-diagnostics', requireAuth, requireRole('ADMIN'), adminController.aiDiagnostics);
    app.post('/api/admin/ai-diagnostics/probe', requireAuth, requireRole('ADMIN'), adminController.probeAi);
    app.patch('/api/agent/availability', requireAuth, requireRole('AGENT'), adminController.setAvailability);
  }
};
