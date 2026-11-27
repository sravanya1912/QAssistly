import type { NextFunction, Request, Response } from 'express';
import { isMongoConnected, persistStore } from '../persistence/mongo.js';

export function persistMutationResponse(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }

  const sendJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (!isMongoConnected() || res.statusCode >= 400) return sendJson(body);

    void persistStore()
      .then(() => sendJson(body))
      .catch((error: unknown) => {
        const errorName = error instanceof Error ? error.name : 'UnknownError';
        console.error(`[persistence] MongoDB write failed (${errorName})`);
        if (!res.headersSent) {
          res.status(503);
          sendJson({ error: 'Your changes could not be saved. Please retry.' });
        }
      });
    return res;
  }) as Response['json'];

  next();
}
