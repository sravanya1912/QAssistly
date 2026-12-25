import type { Application, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../../middleware/auth.js';
import { AppError } from '../../middleware/errorHandler.js';
import { getConversationById, canAccessConversation } from '../conversations/conversation.service.js';
import { handleVoiceTurn, generateTelephonyTwiml } from './voice.service.js';

const voiceTurnSchema = z.object({
  transcript: z.string().trim().min(1).max(4000)
}).strict();

function publish(req: Request, event: string, payload: unknown, room: string) {
  const io = req.app.get('io') as { to: (room: string) => { emit: (event: string, payload: unknown) => void } } | undefined;
  io?.to(room).emit(event, payload);
}

export const voiceController = {
  async processVoiceTurn(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { transcript } = voiceTurnSchema.parse(req.body);
      const conversationId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const conversation = getConversationById(conversationId);
      if (!conversation) throw new AppError('Conversation not found', 404);
      if (!req.user || !canAccessConversation(req.user, conversation)) {
        throw new AppError('Conversation access denied', 403);
      }
      if (['RESOLVED', 'CLOSED'].includes(conversation.status)) {
        throw new AppError('This conversation is already resolved', 409);
      }

      const result = await handleVoiceTurn(conversationId, transcript, req.user.id);

      // Emit new messages over Socket.IO
      publish(req, 'new-message', result.customerMessage, conversationId);
      if (result.aiMessage) {
        publish(req, 'new-message', result.aiMessage, conversationId);
      }

      publish(req, 'conversation-updated', { conversation }, conversationId);
      publish(req, 'conversation-updated', { conversation }, 'agents');

      res.status(200).json({
        success: true,
        customerMessage: result.customerMessage,
        aiMessage: result.aiMessage,
        response: result.response,
        intent: result.intent,
        confidence: result.confidence,
        shouldEscalate: result.shouldEscalate,
        escalationReason: result.escalationReason,
        references: result.references
      });
    } catch (error) {
      next(error);
    }
  },

  handleTelephonyWebhook(req: Request, res: Response) {
    const action = typeof req.query.action === 'string' ? req.query.action : 'menu';
    const body = (req.body ?? {}) as Record<string, string | undefined>;
    const digits = body.Digits || (typeof req.query.Digits === 'string' ? req.query.Digits : undefined);
    const speechResult = body.SpeechResult || (typeof req.query.SpeechResult === 'string' ? req.query.SpeechResult : undefined);
    const from = body.From || (typeof req.query.From === 'string' ? req.query.From : undefined);
    const to = body.To || (typeof req.query.To === 'string' ? req.query.To : undefined);

    const twiml = generateTelephonyTwiml({ action, from, to, digits, speechResult });
    res.setHeader('Content-Type', 'application/xml');
    res.status(200).send(twiml);
  },

  getTelephonyInfo(req: Request, res: Response) {
    const host = req.get('host') ?? 'localhost:4000';
    const protocol = req.protocol ?? 'http';
    res.json({
      status: 'active',
      inAppVoiceCalling: 'enabled',
      telephonyGateway: {
        provider: 'Twilio / SIP Compatible Gateway',
        phoneNumber: '+1 (800) 555-QAST',
        webhookUrl: `${protocol}://${host}/api/voice/telephony-webhook`,
        instructions: 'Configure this webhook URL in your Twilio / telephony provider dashboard for incoming Voice calls (HTTP POST).',
        ivrFeatures: [
          'Option 1: Interactive conversational AI voice assistant (automated knowledge retrieval)',
          'Option 2: Direct routing to live human support agent queue',
          'Option 3: Operating hours and general business information'
        ]
      }
    });
  }
};

export const voiceRoutes = {
  setup(app: Application) {
    app.post('/api/voice/conversations/:id/turn', requireAuth, voiceController.processVoiceTurn.bind(voiceController));
    app.all('/api/voice/telephony-webhook', voiceController.handleTelephonyWebhook.bind(voiceController));
    app.get('/api/voice/telephony-info', voiceController.getTelephonyInfo.bind(voiceController));
  }
};
