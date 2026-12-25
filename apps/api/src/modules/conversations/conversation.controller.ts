import type { Application, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { addMessage, assignConversation, canAccessConversation, createConversation, customerHistory, escalateConversation, getConversationById, listAgentQueue, listConversationMessages, listCustomerConversations, transferConversation, updateConversationMeta, updateConversationStatus, updateConversationTitle } from './conversation.service.js';
import { processSupportRequest } from '../ai/ai.service.js';
import { summarizeConversation } from '../ai/summary.service.js';
import { inMemoryStore } from '../../storage.js';
import type { ConversationRecord, FeedbackRecord } from '../../types.js';
import { atomicAssignConversationInMongo, isMongoConnected } from '../../persistence/mongo.js';
import { randomUUID } from 'node:crypto';

const createConversationSchema = z.object({
  title: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(60).default('general'),
  channel: z.enum(['CHAT', 'VOICE']).default('CHAT')
});

const messageSchema = z.object({
  content: z.string().trim().min(1).max(4000)
});

function canReadConversation(req: AuthenticatedRequest, conversation: NonNullable<ReturnType<typeof getConversationById>>) {
  return Boolean(req.user && canAccessConversation(req.user, conversation));
}

function publish(req: Request, event: string, payload: unknown, room: string) {
  const io = req.app.get('io') as { to: (room: string) => { emit: (event: string, payload: unknown) => void } } | undefined;
  io?.to(room).emit(event, payload);
}

export const conversationController = {
  async list(req: AuthenticatedRequest, res: Response) {
    const userId = typeof req.user?.id === 'string' ? req.user.id : '';
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    res.json({ conversations: listCustomerConversations(userId, q) });
  },

  async get(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (!canReadConversation(req, conversation)) throw new AppError('Conversation access denied', 403);
      const customer = inMemoryStore.users.find((user) => user.id === conversation.customerId);
      const feedback = inMemoryStore.feedback.find((entry) => entry.conversationId === conversation.id);
      res.json({
        conversation,
        customer: customer && req.user?.role !== 'CUSTOMER' ? { id: customer.id, name: customer.name, email: customer.email } : undefined,
        history: req.user?.role !== 'CUSTOMER' ? customerHistory(conversation.customerId, conversation.id) : undefined,
        feedback: feedback ? { rating: feedback.rating, comment: feedback.comment } : undefined
      });
    } catch (error) {
      next(error);
    }
  },

  async create(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = createConversationSchema.parse(req.body);
      if (req.user?.role !== 'CUSTOMER') throw new AppError('Only customers can start a conversation', 403);
      const conversation = createConversation({ ...data, customerId: req.user.id });
      publish(req, 'conversation-created', { conversation }, 'agents');
      res.status(201).json({ conversation });
    } catch (error) {
      next(error);
    }
  },

  async messages(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (!canReadConversation(req, conversation)) throw new AppError('Conversation access denied', 403);
      const pagination = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
      const { limit, offset } = pagination;
      const includeInternal = req.user?.role === 'AGENT' || req.user?.role === 'ADMIN';
      res.json({ messages: listConversationMessages(conversationId, limit, offset, { includeInternal }) });
    } catch (error) {
      next(error);
    }
  },

  async sendMessage(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = messageSchema.parse(req.body);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (!canReadConversation(req, conversation)) throw new AppError('Conversation access denied', 403);
      if (['RESOLVED', 'CLOSED'].includes(conversation.status)) throw new AppError('This conversation is already resolved', 409);
      if (req.user?.role === 'AGENT' && conversation.assignedAgentId !== req.user.id) throw new AppError('Accept this conversation before replying', 403);
      if (req.user?.role === 'CUSTOMER' && conversation.status === 'AGENT_ACTIVE') {
        const agent = inMemoryStore.users.find((user) => user.id === conversation.assignedAgentId);
        if (!agent) {
          conversation.status = 'WAITING_FOR_AGENT';
          conversation.assignedAgentId = null;
        }
      }
      const message = addMessage({
        conversationId,
        senderType: req.user!.role === 'CUSTOMER' ? 'CUSTOMER' : 'AGENT',
        senderId: req.user!.id,
        content: data.content,
        messageType: 'TEXT'
      });
      publish(req, 'new-message', message, conversationId);

      if (req.user?.role === 'CUSTOMER' && conversation.status === 'AI_ACTIVE') {
        const history = listConversationMessages(conversationId).map(({ senderType, content }) => ({ senderType, content }));
        const result = await processSupportRequest(data.content, conversation.category, history);
        conversation.detectedIntent = result.intent.intent;
        conversation.sentiment = result.sentiment.sentiment;
        const aiMessage = addMessage({
          conversationId,
          senderType: 'AI',
          content: result.response,
          messageType: 'TEXT'
        });
        publish(req, 'new-message', aiMessage, conversationId);
        if (result.shouldEscalate) {
          const transcript = listConversationMessages(conversationId).map(({ senderType, content }) => ({ senderType, content }));
          const summary = `AI-generated summary: Issue: ${conversation.title}. Recent context: ${summarizeConversation(transcript).summary}. Status: waiting for human review. Escalation reason: ${result.escalationReason}. Suggested next step: review the customer's issue and verify any account details.`;
          const updated = escalateConversation(conversationId, result.escalationReason ?? 'Escalated to human support', summary);
          if (updated?.status === 'WAITING_FOR_AGENT') {
            const handoff = addMessage({ conversationId, senderType: 'SYSTEM', content: 'Your request is in the human support queue. An agent has not yet accepted it.', messageType: 'SYSTEM' });
            publish(req, 'new-message', handoff, conversationId);
          } else if (updated?.assignedAgentId) {
            const handoff = addMessage({ conversationId, senderType: 'SYSTEM', content: 'A support agent has accepted your conversation.', messageType: 'SYSTEM' });
            publish(req, 'new-message', handoff, conversationId);
          }
          publish(req, 'conversation-updated', { conversation: updated }, conversationId);
          publish(req, 'conversation-updated', { conversation: updated }, 'agents');
        }
      }

      publish(req, 'typing', { userId: req.user!.id, role: req.user!.role, isTyping: false }, conversationId);
      publish(req, 'conversation-updated', { conversation }, conversationId);
      publish(req, 'conversation-updated', { conversation }, 'agents');
      res.status(201).json({ message, conversation });
    } catch (error) {
      next(error);
    }
  },

  async updateStatus(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const status = z.enum(['RESOLVED', 'CLOSED', 'AGENT_ACTIVE', 'AI_ACTIVE']).parse(req.body.status);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (req.user?.role !== 'ADMIN' && (req.user?.role !== 'AGENT' || conversation.assignedAgentId !== req.user.id)) {
        throw new AppError('Only the assigned agent or an administrator can change this conversation status', 403);
      }
      if (status === 'AGENT_ACTIVE' && !conversation.assignedAgentId) {
        throw new AppError('This conversation has no assigned agent to reopen with', 409);
      }
      const updated = updateConversationStatus(conversationId, status);
      if (!updated) throw new AppError('Conversation not found', 404);
      if (status === 'AGENT_ACTIVE' || status === 'AI_ACTIVE') {
        const message = addMessage({ conversationId, senderType: 'SYSTEM', content: 'This conversation was reopened.', messageType: 'SYSTEM' });
        publish(req, 'new-message', message, conversationId);
      }
      if (status === 'RESOLVED') {
        const message = addMessage({ conversationId, senderType: 'SYSTEM', content: 'This conversation has been resolved. You can rate the support experience.', messageType: 'SYSTEM' });
        publish(req, 'new-message', message, conversationId);
      }
      publish(req, 'conversation-updated', { conversation: updated }, conversationId);
      publish(req, 'conversation-updated', { conversation: updated }, 'agents');
      res.json({ conversation: updated });
    } catch (error) {
      next(error);
    }
  },

  updateMeta(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = z.object({
        priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
        tags: z.array(z.string().trim().min(1).max(32)).max(12).optional()
      }).strict().refine((value) => value.priority !== undefined || value.tags !== undefined, 'Provide priority or tags');
      const payload = data.parse(req.body);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (req.user?.role !== 'ADMIN' && conversation.assignedAgentId !== req.user!.id) throw new AppError('Conversation access denied', 403);
      const updated = updateConversationMeta(conversationId, payload);
      publish(req, 'conversation-updated', { conversation: updated }, conversationId);
      publish(req, 'conversation-updated', { conversation: updated }, 'agents');
      res.json({ conversation: updated });
    } catch (error) {
      next(error);
    }
  },

  addNote(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { content } = messageSchema.parse(req.body);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (req.user?.role !== 'ADMIN' && conversation.assignedAgentId !== req.user!.id) throw new AppError('Conversation access denied', 403);
      const note = addMessage({
        conversationId,
        senderType: 'AGENT',
        senderId: req.user!.id,
        content,
        messageType: 'INTERNAL'
      });
      if (conversation.assignedAgentId) {
        publish(req, 'internal-note', note, `agent:${conversation.assignedAgentId}`);
      }
      if (req.user?.role === 'ADMIN' && req.user.id !== conversation.assignedAgentId) {
        publish(req, 'internal-note', note, `agent:${req.user.id}`);
      }
      res.status(201).json({ message: note });
    } catch (error) {
      next(error);
    }
  },

  savedReplies(req: AuthenticatedRequest, res: Response) {
    const agent = inMemoryStore.users.find((user) => user.id === req.user!.id);
    res.json({ replies: agent?.savedReplies ?? defaultSavedReplies() });
  },

  saveReply(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const input = z.object({ title: z.string().trim().min(2).max(80), content: z.string().trim().min(1).max(1000) }).strict().parse(req.body);
      const agent = inMemoryStore.users.find((user) => user.id === req.user!.id && user.role === 'AGENT');
      if (!agent) throw new AppError('Agent account not found', 404);
      agent.savedReplies = [...(agent.savedReplies?.length ? agent.savedReplies : defaultSavedReplies()), { id: randomUUID(), ...input }].slice(-20);
      agent.updatedAt = new Date().toISOString();
      res.status(201).json({ replies: agent.savedReplies });
    } catch (error) {
      next(error);
    }
  },

  queue(req: AuthenticatedRequest, res: Response) {
    res.json({ conversations: listAgentQueue(req.user!.id) });
  },

  async accept(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      let conversation: ConversationRecord | null = null;
      if (isMongoConnected()) {
        conversation = await atomicAssignConversationInMongo(conversationId, req.user!.id);
        if (conversation) {
          const inMem = getConversationById(conversationId);
          if (inMem) {
            inMem.assignedAgentId = req.user!.id;
            inMem.status = 'AGENT_ACTIVE';
            inMem.assignedAt = conversation.assignedAt;
            inMem.updatedAt = conversation.updatedAt;
          }
        }
      } else {
        conversation = assignConversation(conversationId, req.user!.id);
      }
      if (!conversation) throw new AppError('This conversation is no longer available to accept', 409);
      const message = addMessage({ conversationId, senderType: 'SYSTEM', content: 'A support agent has accepted your conversation.', messageType: 'SYSTEM' });
      publish(req, 'new-message', message, conversationId);
      publish(req, 'conversation-updated', { conversation }, conversationId);
      publish(req, 'conversation-updated', { conversation }, 'agents');
      res.json({ conversation });
    } catch (error) {
      next(error);
    }
  },

  async updateTitle(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { title } = z.object({ title: z.string().trim().min(2).max(120) }).strict().parse(req.body);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (!canReadConversation(req, conversation)) throw new AppError('Conversation access denied', 403);
      const updated = updateConversationTitle(conversationId, title);
      publish(req, 'conversation-updated', { conversation: updated }, conversationId);
      publish(req, 'conversation-updated', { conversation: updated }, 'agents');
      res.json({ conversation: updated });
    } catch (error) {
      next(error);
    }
  },

  async reopen(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (!canReadConversation(req, conversation)) throw new AppError('Conversation access denied', 403);
      if (conversation.status !== 'RESOLVED' && conversation.status !== 'CLOSED') {
        throw new AppError('Only resolved or closed conversations can be reopened', 400);
      }
      const nextStatus = conversation.assignedAgentId ? 'AGENT_ACTIVE' : 'WAITING_FOR_AGENT';
      const updated = updateConversationStatus(conversationId, nextStatus);
      const message = addMessage({
        conversationId,
        senderType: 'SYSTEM',
        content: 'This conversation was reopened.',
        messageType: 'SYSTEM'
      });
      publish(req, 'new-message', message, conversationId);
      publish(req, 'conversation-updated', { conversation: updated }, conversationId);
      publish(req, 'conversation-updated', { conversation: updated }, 'agents');
      res.json({ conversation: updated });
    } catch (error) {
      next(error);
    }
  },

  transfer(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { agentId } = z.object({ agentId: z.string().min(1).max(100) }).strict().parse(req.body);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = transferConversation(conversationId, req.user!.id, agentId);
      if (!conversation) throw new AppError('The selected agent is unavailable or the conversation cannot be transferred', 409);
      const systemMessage = addMessage({ conversationId, senderType: 'SYSTEM', content: 'This conversation was transferred to another support agent.', messageType: 'SYSTEM' });
      publish(req, 'new-message', systemMessage, conversationId);
      publish(req, 'conversation-updated', { conversation }, conversationId);
      publish(req, 'conversation-updated', { conversation }, 'agents');
      res.json({ conversation });
    } catch (error) {
      next(error);
    }
  },

  requestHuman(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (conversation.customerId !== req.user!.id) throw new AppError('Conversation access denied', 403);
      if (['RESOLVED', 'CLOSED'].includes(conversation.status)) throw new AppError('This conversation is already resolved', 409);
      const transcript = listConversationMessages(conversationId).map(({ senderType, content }) => ({ senderType, content }));
      const summary = `AI-generated summary: Issue: ${conversation.title}. Recent context: ${summarizeConversation(transcript).summary}. Status: waiting for human review. Escalation reason: Customer requested human support. Suggested next step: review the customer's issue and verify any account details.`;
      const updated = escalateConversation(conversationId, 'Customer requested human support', summary);
      if (updated?.status === 'WAITING_FOR_AGENT') {
        const message = addMessage({ conversationId, senderType: 'SYSTEM', content: 'Your request is in the human support queue. An agent has not yet accepted it.', messageType: 'SYSTEM' });
        publish(req, 'new-message', message, conversationId);
      } else if (updated?.assignedAgentId) {
        const message = addMessage({ conversationId, senderType: 'SYSTEM', content: 'A support agent has accepted your conversation.', messageType: 'SYSTEM' });
        publish(req, 'new-message', message, conversationId);
      }
      publish(req, 'conversation-updated', { conversation: updated }, conversationId);
      publish(req, 'conversation-updated', { conversation: updated }, 'agents');
      res.json({ conversation: updated });
    } catch (error) {
      next(error);
    }
  },

  submitFeedback(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { rating, comment } = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() }).parse(req.body);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (conversation.customerId !== req.user!.id) throw new AppError('Conversation access denied', 403);
      if (conversation.status !== 'RESOLVED' && conversation.status !== 'CLOSED') throw new AppError('Feedback is available after resolution', 409);
      const existing = inMemoryStore.feedback.find((entry) => entry.conversationId === conversationId);
      if (existing) throw new AppError('Feedback has already been submitted', 409);
      const feedback: FeedbackRecord = { id: randomUUID(), conversationId, customerId: req.user!.id, rating, comment, createdAt: new Date().toISOString() };
      inMemoryStore.feedback.push(feedback);
      res.status(201).json({ feedback });
    } catch (error) {
      next(error);
    }
  }
};

export const conversationRoutes = {
  setup(app: Application) {
    app.get('/api/conversations', requireAuth, conversationController.list.bind(conversationController));
    app.post('/api/conversations', requireAuth, conversationController.create.bind(conversationController));
    app.get('/api/agent/conversations', requireAuth, requireRole('AGENT', 'ADMIN'), conversationController.queue.bind(conversationController));
    app.get('/api/agent/available', requireAuth, requireRole('AGENT'), (req: AuthenticatedRequest, res) => {
      res.json({ agents: inMemoryStore.users.filter((user) => user.id !== req.user!.id && user.role === 'AGENT' && user.available !== false && inMemoryStore.connectedAgentIds.has(user.id)).map(({ id, name }) => ({ id, name })) });
    });
    app.post('/api/conversations/:id/accept', requireAuth, requireRole('AGENT'), conversationController.accept.bind(conversationController));
    app.post('/api/conversations/:id/transfer', requireAuth, requireRole('AGENT'), conversationController.transfer.bind(conversationController));
    app.post('/api/conversations/:id/handoff', requireAuth, requireRole('CUSTOMER'), conversationController.requestHuman.bind(conversationController));
    app.get('/api/conversations/:id', requireAuth, conversationController.get.bind(conversationController));
    app.get('/api/conversations/:id/messages', requireAuth, conversationController.messages.bind(conversationController));
    app.post('/api/conversations/:id/messages', requireAuth, requireRole('CUSTOMER', 'AGENT'), conversationController.sendMessage.bind(conversationController));
    app.patch('/api/conversations/:id/status', requireAuth, conversationController.updateStatus.bind(conversationController));
    app.patch('/api/conversations/:id/title', requireAuth, conversationController.updateTitle.bind(conversationController));
    app.post('/api/conversations/:id/reopen', requireAuth, conversationController.reopen.bind(conversationController));
    app.patch('/api/conversations/:id/meta', requireAuth, requireRole('AGENT', 'ADMIN'), conversationController.updateMeta.bind(conversationController));
    app.post('/api/conversations/:id/notes', requireAuth, requireRole('AGENT', 'ADMIN'), conversationController.addNote.bind(conversationController));
    app.get('/api/agent/saved-replies', requireAuth, requireRole('AGENT'), conversationController.savedReplies.bind(conversationController));
    app.post('/api/agent/saved-replies', requireAuth, requireRole('AGENT'), conversationController.saveReply.bind(conversationController));
    app.post('/api/conversations/:id/feedback', requireAuth, requireRole('CUSTOMER'), conversationController.submitFeedback.bind(conversationController));
  }
};

function defaultSavedReplies() {
  return [
    { id: 'sr-greeting', title: 'Greeting', content: 'Hello, I am taking over this conversation and have reviewed the previous messages. How can I help from here?' },
    { id: 'sr-wait', title: 'Need a moment', content: 'Thank you for waiting. I am checking this with the information we have and will reply shortly.' },
    { id: 'sr-resolved', title: 'Confirm resolution', content: 'I believe this is resolved. Reply if you still need help; otherwise I will close the conversation.' }
  ];
}
