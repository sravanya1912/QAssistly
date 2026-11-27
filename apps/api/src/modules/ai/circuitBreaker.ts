import { logger } from '../../utils/logger.js';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
  failureThreshold: number;
  resetTimeoutMs: number;
  requestTimeoutMs: number;
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failureCount = 0;
  private successCount = 0;
  private consecutiveFailures = 0;
  private lastFailureTime = 0;
  private nextAttemptTime = 0;
  private readonly config: CircuitBreakerConfig;

  constructor(config: Partial<CircuitBreakerConfig> = {}) {
    this.config = {
      failureThreshold: config.failureThreshold ?? 3,
      resetTimeoutMs: config.resetTimeoutMs ?? 20000,
      requestTimeoutMs: config.requestTimeoutMs ?? 8000
    };
  }

  getState(): CircuitState {
    if (this.state === 'OPEN' && Date.now() >= this.nextAttemptTime) {
      this.state = 'HALF_OPEN';
      logger.info('[circuit-breaker] Reset timeout elapsed; state changed from OPEN to HALF_OPEN');
    }
    return this.state;
  }

  getStatus() {
    return {
      state: this.getState(),
      failureCount: this.failureCount,
      successCount: this.successCount,
      consecutiveFailures: this.consecutiveFailures,
      lastFailureTime: this.lastFailureTime > 0 ? new Date(this.lastFailureTime).toISOString() : null,
      nextAttemptTime: this.nextAttemptTime > 0 ? new Date(this.nextAttemptTime).toISOString() : null
    };
  }

  async execute<T>(action: (signal: AbortSignal) => Promise<T>, fallback: () => Promise<T>): Promise<T> {
    const currentState = this.getState();

    if (currentState === 'OPEN') {
      logger.warn('[circuit-breaker] Circuit is OPEN; fast-failing to fallback', {
        nextAttemptTime: new Date(this.nextAttemptTime).toISOString()
      });
      return fallback();
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);

    try {
      const result = await action(controller.signal);
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure(error);
      return fallback();
    } finally {
      clearTimeout(timer);
    }
  }

  private onSuccess() {
    this.successCount += 1;
    this.consecutiveFailures = 0;
    if (this.state === 'HALF_OPEN') {
      logger.info('[circuit-breaker] Probe call succeeded; circuit reset from HALF_OPEN to CLOSED');
      this.state = 'CLOSED';
    }
  }

  private onFailure(error: unknown) {
    this.failureCount += 1;
    this.consecutiveFailures += 1;
    this.lastFailureTime = Date.now();

    const errName = error instanceof Error ? error.name : 'Unknown';
    const errMsg = error instanceof Error ? error.message : String(error);

    logger.warn('[circuit-breaker] Action execution failed', {
      errorName: errName,
      errorMessage: errMsg,
      consecutiveFailures: this.consecutiveFailures,
      threshold: this.config.failureThreshold
    });

    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.config.failureThreshold) {
      this.state = 'OPEN';
      // Exponential backoff multiplier for subsequent opens
      const backoffMultiplier = Math.min(Math.pow(2, Math.max(0, this.consecutiveFailures - this.config.failureThreshold)), 8);
      const jitter = Math.floor(Math.random() * 1000);
      const cooldown = (this.config.resetTimeoutMs * backoffMultiplier) + jitter;
      this.nextAttemptTime = Date.now() + cooldown;
      logger.error('[circuit-breaker] Circuit breaker tripped to OPEN', {
        consecutiveFailures: this.consecutiveFailures,
        cooldownMs: cooldown,
        nextAttemptTime: new Date(this.nextAttemptTime).toISOString()
      });
    }
  }

  // Explicit reset for testing
  reset() {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.successCount = 0;
    this.consecutiveFailures = 0;
    this.lastFailureTime = 0;
    this.nextAttemptTime = 0;
  }

  // For chaos/simulation testing
  trip() {
    this.state = 'OPEN';
    this.consecutiveFailures = this.config.failureThreshold;
    this.lastFailureTime = Date.now();
    this.nextAttemptTime = Date.now() + this.config.resetTimeoutMs;
  }
}

export const aiCircuitBreaker = new CircuitBreaker();
