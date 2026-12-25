import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

export type AIDiagnosticReport = {
  configuredProvider: string;
  activeProvider: string;
  configuredModel: string;
  activeModel: string;
  connectivity: 'verified' | 'degraded' | 'disconnected' | 'untested';
  lastSuccessfulRequestAt: string | null;
  lastResponseStatus: number | null;
  lastLatencyMs: number | null;
  lastErrorCategory: string | null;
  lastErrorMessage: string | null;
  lastFallbackUsed: boolean;
  totalRequests: number;
  successfulRequests: number;
  fallbackCount: number;
};

class AIDiagnosticsManager {
  private state: AIDiagnosticReport = {
    configuredProvider: env.aiProvider,
    activeProvider: env.aiProvider === 'openai-compatible' && env.llmApiKey ? 'gemini' : 'local-deterministic',
    configuredModel: env.llmModel,
    activeModel: env.llmModel,
    connectivity: env.aiProvider === 'openai-compatible' && env.llmApiKey ? 'untested' : 'disconnected',
    lastSuccessfulRequestAt: null,
    lastResponseStatus: null,
    lastLatencyMs: null,
    lastErrorCategory: null,
    lastErrorMessage: null,
    lastFallbackUsed: false,
    totalRequests: 0,
    successfulRequests: 0,
    fallbackCount: 0
  };

  recordSuccess(params: { model: string; latencyMs: number; status: number }) {
    this.state.totalRequests += 1;
    this.state.successfulRequests += 1;
    this.state.activeModel = params.model;
    this.state.activeProvider = 'gemini';
    this.state.connectivity = 'verified';
    this.state.lastSuccessfulRequestAt = new Date().toISOString();
    this.state.lastResponseStatus = params.status;
    this.state.lastLatencyMs = params.latencyMs;
    this.state.lastErrorCategory = null;
    this.state.lastErrorMessage = null;
    this.state.lastFallbackUsed = false;
  }

  recordFailure(params: {
    status?: number;
    errorCategory: string;
    errorMessage: string;
    latencyMs?: number;
    fallbackUsed: boolean;
  }) {
    this.state.totalRequests += 1;
    if (params.fallbackUsed) {
      this.state.fallbackCount += 1;
      this.state.lastFallbackUsed = true;
    }
    this.state.lastResponseStatus = params.status ?? null;
    this.state.lastLatencyMs = params.latencyMs ?? null;
    this.state.lastErrorCategory = params.errorCategory;
    this.state.lastErrorMessage = params.errorMessage;
    this.state.connectivity = this.state.successfulRequests > 0 ? 'degraded' : 'disconnected';
    logger.warn(`[ai-diagnostics] Provider failure recorded: category=${params.errorCategory}, status=${params.status}`);
  }

  getReport(): AIDiagnosticReport {
    return { ...this.state };
  }

  async probeGeminiConnectivity(): Promise<{ success: boolean; model: string; latencyMs: number; status: number; error?: string }> {
    if (env.aiProvider !== 'openai-compatible' || !env.llmApiKey) {
      return { success: false, model: env.llmModel, latencyMs: 0, status: 0, error: 'AI_PROVIDER is not openai-compatible or LLM_API_KEY is not configured' };
    }

    const candidateModels = [env.llmModel, 'gemini-3.1-flash-lite', 'gemini-3.5-flash'];
    const startTime = Date.now();

    for (const model of candidateModels) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const res = await fetch(env.llmApiUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.llmApiKey}`,
            'Content-Type': 'application/json'
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            temperature: 0.1,
            max_tokens: 30,
            messages: [{ role: 'user', content: 'Respond with the single word "READY"' }]
          })
        }).finally(() => clearTimeout(timer));

        const latencyMs = Date.now() - startTime;
        if (res.ok) {
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const content = data?.choices?.[0]?.message?.content?.trim();
          if (content) {
            this.recordSuccess({ model, latencyMs, status: res.status });
            return { success: true, model, latencyMs, status: res.status };
          }
        } else {
          const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string } };
          const errMsg = errData.error?.message ?? res.statusText;
          logger.warn(`[ai-probe] Model ${model} returned HTTP ${res.status}: ${errMsg}`);
        }
      } catch (err) {
        const errStr = err instanceof Error ? err.message : String(err);
        logger.warn(`[ai-probe] Model ${model} probe error: ${errStr}`);
      }
    }

    const latencyMs = Date.now() - startTime;
    this.recordFailure({
      errorCategory: 'probe_failed',
      errorMessage: 'All probe attempts failed to verify Gemini response',
      latencyMs,
      fallbackUsed: false
    });

    return { success: false, model: env.llmModel, latencyMs, status: this.state.lastResponseStatus ?? 500, error: this.state.lastErrorMessage ?? 'Probe failed' };
  }
}

export const aiDiagnostics = new AIDiagnosticsManager();
