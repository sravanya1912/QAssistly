import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@qassistly/shared';
import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';
import { Roles } from '@qassistly/shared';
import { tokenDenylist } from '../modules/auth/tokenDenylist.js';
import { inMemoryStore } from '../storage.js';

export type AuthenticatedRequest = Request & {
  user?: {
    id: string;
    email: string;
    role: UserRole;
  };
};

export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return next(new AppError('Authentication required', 401));
  }

  if (tokenDenylist.isRevoked(token)) {
    return next(new AppError('Token has been revoked', 401));
  }

  try {
    const payload = jwt.verify(token, env.jwtSecret) as {
      userId: string;
      email: string;
      role: UserRole;
    };
    if (!payload.userId || !payload.email || !Object.values(Roles).includes(payload.role)) {
      throw new Error('Invalid token payload');
    }

    const user = inMemoryStore.users.find((entry) => entry.id === payload.userId);
    if (user?.status === 'SUSPENDED') {
      return next(new AppError('Account has been suspended. Please contact administrator.', 403));
    }

    req.user = {
      id: payload.userId,
      email: payload.email,
      role: payload.role
    };

    return next();
  } catch {
    return next(new AppError('Invalid or expired token', 401));
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }

    if (!roles.includes(req.user.role)) {
      return next(new AppError('You do not have permission to access this resource', 403));
    }

    return next();
  };
}
