import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from '../utils/logger.js';

export class AppError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

export function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction) {
  const statusCode = err instanceof AppError ? err.statusCode : err instanceof ZodError ? 400 : 500;
  const requestId = (req.headers['x-request-id'] as string) || (res.getHeader('X-Request-Id') as string) || undefined;

  const message = err instanceof AppError
    ? err.message
    : err instanceof ZodError
      ? 'Request validation failed'
      : process.env.NODE_ENV === 'production' ? 'Unexpected server error' : err.message || 'Unexpected server error';

  if (statusCode >= 500) {
    logger.error(`Internal Server Error on ${req.method} ${req.originalUrl || req.url}`, {
      requestId,
      statusCode,
      errName: err.name,
      errMessage: err.message
    }, err);
  }

  res.status(statusCode).json({
    error: message,
    message,
    status: statusCode,
    ...(requestId ? { requestId } : {}),
    ...(err instanceof ZodError ? { details: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) } : {})
  });
}
