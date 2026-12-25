import { env } from '../config/env.js';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogPayload {
  timestamp: string;
  level: LogLevel;
  service: string;
  message: string;
  requestId?: string;
  context?: Record<string, unknown>;
  error?: {
    name?: string;
    message: string;
    stack?: string;
  };
}

const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'authorization',
  'jwtsecret',
  'llmapikey',
  'cookie',
  'secret'
]);

function maskSensitiveData(obj: unknown, depth = 0): unknown {
  if (depth > 5 || obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') {
    // If looks like a JWT or long bearer token, mask it
    if (obj.startsWith('Bearer ') || (obj.split('.').length === 3 && obj.length > 30)) {
      return '[REDACTED_TOKEN]';
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => maskSensitiveData(item, depth + 1));
  }
  if (typeof obj === 'object') {
    const masked: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        masked[key] = '[REDACTED]';
      } else {
        masked[key] = maskSensitiveData(value, depth + 1);
      }
    }
    return masked;
  }
  return obj;
}

function writeLog(level: LogLevel, message: string, context?: Record<string, unknown>, err?: unknown) {
  // In test environment, skip normal log spam unless it's error
  if (env.nodeEnv === 'test' && level === 'debug') return;

  const payload: LogPayload = {
    timestamp: new Date().toISOString(),
    level,
    service: 'qassistly-api',
    message
  };

  if (context) {
    if (typeof context.requestId === 'string') {
      payload.requestId = context.requestId;
      const rest = { ...context };
      delete rest.requestId;
      payload.context = maskSensitiveData(rest) as Record<string, unknown>;
    } else {
      payload.context = maskSensitiveData(context) as Record<string, unknown>;
    }
  }

  if (err instanceof Error) {
    payload.error = {
      name: err.name,
      message: err.message,
      stack: env.nodeEnv === 'production' ? undefined : err.stack
    };
  } else if (err && typeof err === 'object') {
    payload.error = {
      message: JSON.stringify(maskSensitiveData(err))
    };
  }

  if (env.nodeEnv === 'production') {
    const line = JSON.stringify(payload);
    if (level === 'error') {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  } else {
    const prefix = `[${payload.timestamp}] [${level.toUpperCase()}]`;
    const reqStr = payload.requestId ? ` [req:${payload.requestId.slice(0, 8)}]` : '';
    const ctxStr = payload.context && Object.keys(payload.context).length > 0 ? ` ${JSON.stringify(payload.context)}` : '';
    const errStr = payload.error ? ` Error: ${payload.error.message}` : '';

    if (level === 'error') {
      console.error(`${prefix}${reqStr} ${message}${ctxStr}${errStr}`);
      if (payload.error?.stack && env.nodeEnv !== 'test') {
        console.error(payload.error.stack);
      }
    } else if (level === 'warn') {
      console.warn(`${prefix}${reqStr} ${message}${ctxStr}`);
    } else {
      console.log(`${prefix}${reqStr} ${message}${ctxStr}`);
    }
  }
}

export const logger = {
  debug(message: string, context?: Record<string, unknown>) {
    writeLog('debug', message, context);
  },
  info(message: string, context?: Record<string, unknown>) {
    writeLog('info', message, context);
  },
  warn(message: string, context?: Record<string, unknown>) {
    writeLog('warn', message, context);
  },
  error(message: string, contextOrError?: Record<string, unknown> | unknown, maybeErr?: unknown) {
    if (contextOrError instanceof Error) {
      writeLog('error', message, undefined, contextOrError);
    } else {
      writeLog('error', message, contextOrError as Record<string, unknown>, maybeErr);
    }
  }
};
