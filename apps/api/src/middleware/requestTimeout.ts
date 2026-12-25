import type { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger.js';

export function requestTimeout(timeoutMs = 15000) {
  return (req: Request, res: Response, next: NextFunction) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (!res.headersSent) {
        logger.warn('Request timed out', {
          method: req.method,
          path: req.path,
          timeoutMs,
          requestId: req.headers['x-request-id'] as string | undefined
        });
        res.status(504).json({
          error: 'Request timeout: the server took too long to respond.',
          status: 504
        });
      }
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
    };

    res.once('finish', cleanup);
    res.once('close', cleanup);

    // Attach flag to request so downstream handlers can check if aborted
    Object.defineProperty(req, 'timedOut', {
      get() {
        return timedOut;
      }
    });

    next();
  };
}
