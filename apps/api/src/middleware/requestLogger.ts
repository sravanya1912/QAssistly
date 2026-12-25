import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { logger } from '../utils/logger.js';

export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();
  const requestId = (req.headers['x-request-id'] as string) || randomUUID();
  req.headers['x-request-id'] = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.once('finish', () => {
    const durationMs = Date.now() - start;
    const statusCode = res.statusCode;
    const logData = {
      requestId,
      method: req.method,
      path: req.originalUrl || req.url,
      statusCode,
      durationMs,
      ip: req.ip
    };

    if (statusCode >= 500) {
      logger.error(`HTTP ${req.method} ${req.originalUrl} failed with status ${statusCode}`, logData);
    } else if (statusCode >= 400) {
      logger.warn(`HTTP ${req.method} ${req.originalUrl} returned client error ${statusCode}`, logData);
    } else {
      // Don't spam health checks in debug/info
      if (req.path === '/api/health' || req.path === '/api/live') {
        logger.debug(`HTTP ${req.method} ${req.originalUrl} ${statusCode} (${durationMs}ms)`, logData);
      } else {
        logger.info(`HTTP ${req.method} ${req.originalUrl} ${statusCode} (${durationMs}ms)`, logData);
      }
    }
  });

  next();
}
