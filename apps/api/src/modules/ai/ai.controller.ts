import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { processSupportRequest } from './ai.service.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';

const aiRequestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  category: z.string().trim().max(60).optional(),
  history: z.array(z.object({
    senderType: z.string(),
    content: z.string()
  })).optional()
}).strict();

export const aiController = {
  async handle(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = aiRequestSchema.parse(req.body);
      const result = await processSupportRequest(payload.message, payload.category, payload.history);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
};

export const aiRoutes = {
  setup(app: import('express').Application) {
    app.post('/api/ai/chat', requireAuth, requireRole('CUSTOMER', 'AGENT'), aiController.handle.bind(aiController));
  }
};
