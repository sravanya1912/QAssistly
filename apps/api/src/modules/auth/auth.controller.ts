import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { registerUser, loginUser, getUserById, sanitizeUser, requestPasswordReset, resetPassword, signToken } from './auth.service.js';
import { requireAuth, type AuthenticatedRequest } from '../../middleware/auth.js';
import { tokenDenylist } from './tokenDenylist.js';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128)
}).strict();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(10).max(128)
}).strict();

const forgotPasswordSchema = z.object({
  email: z.string().trim().email()
}).strict();

const resetPasswordSchema = z.object({
  token: z.string().min(16).max(128),
  newPassword: z.string().min(10).max(128)
}).strict();

export const authController = {
  async register(req: Request, res: Response, next: NextFunction) {
    try {
      const data = registerSchema.parse(req.body);
      const result = await registerUser(data);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  },

  async login(req: Request, res: Response, next: NextFunction) {
    try {
      const data = loginSchema.parse(req.body);
      const result = await loginUser(data);
      res.json(result);
    } catch (error) {
      next(error);
    }
  },

  async me(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Authentication required', 401);
      const user = getUserById(req.user.id);
      if (!user) throw new AppError('User not found', 404);
      res.json({ user: sanitizeUser(user) });
    } catch (error) {
      next(error);
    }
  },

  async forgotPassword(req: Request, res: Response, next: NextFunction) {
    try {
      const { email } = forgotPasswordSchema.parse(req.body);
      const result = await requestPasswordReset(email);
      res.json(result);
    } catch (error) {
      next(error);
    }
  },

  async resetPassword(req: Request, res: Response, next: NextFunction) {
    try {
      const { token, newPassword } = resetPasswordSchema.parse(req.body);
      const result = await resetPassword(token, newPassword);
      res.json(result);
    } catch (error) {
      next(error);
    }
  },

  async refresh(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Authentication required', 401);
      const user = getUserById(req.user.id);
      if (!user || user.status === 'SUSPENDED') {
        throw new AppError('User account not found or suspended', 403);
      }
      const newToken = signToken(user);
      res.json({ token: newToken, user: sanitizeUser(user) });
    } catch (error) {
      next(error);
    }
  },

  logout(req: Request, res: Response) {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (token) {
      tokenDenylist.revoke(token);
    }
    res.json({ message: 'Logged out' });
  }
};

export const authRoutes = {
  setup(app: import('express').Application) {
    app.post('/api/auth/register', authController.register.bind(authController));
    app.post('/api/auth/login', authController.login.bind(authController));
    app.get('/api/auth/me', requireAuth, authController.me.bind(authController));
    app.post('/api/auth/logout', requireAuth, authController.logout.bind(authController));
    app.post('/api/auth/forgot-password', authController.forgotPassword.bind(authController));
    app.post('/api/auth/reset-password', authController.resetPassword.bind(authController));
    app.post('/api/auth/refresh', requireAuth, authController.refresh.bind(authController));
  }
};
