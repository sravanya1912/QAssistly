import type { Application, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../../middleware/auth.js';
import { createKnowledgeArticle, listKnowledgeArticles, searchKnowledgeArticles, updateKnowledgeArticle } from './knowledge.service.js';
import { AppError } from '../../middleware/errorHandler.js';

const articleSchema = z.object({
  title: z.string().min(2),
  category: z.string().min(2),
  content: z.string().min(10),
  keywords: z.array(z.string()).default([]),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional()
});

export const knowledgeController = {
  async list(_req: Request, res: Response) {
    res.json({ articles: listKnowledgeArticles() });
  },

  async search(req: Request, res: Response) {
    const query = z.object({ q: z.string().trim().max(200).optional() }).parse(req.query).q ?? '';
    res.json({ articles: searchKnowledgeArticles(query) });
  },

  async create(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = articleSchema.parse(req.body);
      const article = createKnowledgeArticle({ ...data, authorId: req.user?.id ?? null });
      res.status(201).json({ article });
    } catch (error) {
      next(error);
    }
  },

  async update(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = articleSchema.partial().strict().refine((input) => Object.keys(input).length > 0, 'Provide at least one field to update').parse(req.body);
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const article = updateKnowledgeArticle(id, data);
      if (!article) throw new AppError('Knowledge article not found', 404);
      res.json({ article });
    } catch (error) {
      next(error);
    }
  }
};

export const knowledgeRoutes = {
  setup(app: Application) {
    app.get('/api/knowledge', knowledgeController.list.bind(knowledgeController));
    app.get('/api/knowledge/search', knowledgeController.search.bind(knowledgeController));
    app.post('/api/knowledge', requireAuth, requireRole('ADMIN'), knowledgeController.create.bind(knowledgeController));
    app.patch('/api/knowledge/:id', requireAuth, requireRole('ADMIN'), knowledgeController.update.bind(knowledgeController));
  }
};
