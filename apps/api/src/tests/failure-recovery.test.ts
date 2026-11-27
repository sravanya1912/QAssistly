import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../app.js';
import { env } from '../config/env.js';
import { seedData } from '../storage.js';
import { aiCircuitBreaker } from '../modules/ai/circuitBreaker.js';
import { generateProviderReply } from '../modules/ai/llm.service.js';
import { tokenDenylist } from '../modules/auth/tokenDenylist.js';
import type { KnowledgeArticleRecord } from '../types.js';

const mockArticle: KnowledgeArticleRecord = {
  id: 'article-fail-1',
  title: 'Test article',
  category: 'GENERAL',
  content: 'Here is test guidance.',
  keywords: ['test'],
  status: 'PUBLISHED',
  authorId: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
};

const originalEnv = { ...env };

beforeEach(async () => {
  await seedData();
  aiCircuitBreaker.reset();
  tokenDenylist.clear();
});

afterEach(() => {
  Object.assign(env, originalEnv);
  aiCircuitBreaker.reset();
  tokenDenylist.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Phase 11: Failure Simulation & Recovery Tests', () => {
  describe('AI Provider Failure & Circuit Breaker', () => {
    it('trips the circuit breaker to OPEN after consecutive provider failures and fast-fails', async () => {
      env.aiProvider = 'openai-compatible';
      env.llmApiKey = 'mock-key';
      env.llmApiUrl = 'https://fake-ai-api.test/completions';

      // Mock fetch failing with network errors
      const fetchMock = vi.fn().mockRejectedValue(new Error('upstream connection failed'));
      vi.stubGlobal('fetch', fetchMock);

      expect(aiCircuitBreaker.getState()).toBe('CLOSED');

      // Failure 1 (retries 2 times internally)
      await generateProviderReply('test query 1', [mockArticle]);
      // Failure 2
      await generateProviderReply('test query 2', [mockArticle]);
      // Failure 3 (should trip breaker)
      await generateProviderReply('test query 3', [mockArticle]);

      expect(aiCircuitBreaker.getState()).toBe('OPEN');

      // Now circuit is OPEN: next call must NOT call fetch at all!
      const callsBefore = fetchMock.mock.calls.length;
      const fallbackResult = await generateProviderReply('test query 4', [mockArticle]);

      expect(fallbackResult).toBeNull(); // fast fallback
      expect(fetchMock.mock.calls.length).toBe(callsBefore); // No new fetch attempted
    });

    it('reflects circuit breaker health on the /api/ready readiness probe', async () => {
      // Normal state: ready
      const resBefore = await request(app).get('/api/ready');
      expect(resBefore.status).toBe(200);
      expect(resBefore.body.checks.aiCircuitBreaker.healthy).toBe(true);

      // Manually trip the circuit
      aiCircuitBreaker.trip();
      expect(aiCircuitBreaker.getState()).toBe('OPEN');

      const resAfter = await request(app).get('/api/ready');
      expect(resAfter.body.checks.aiCircuitBreaker.state).toBe('OPEN');
      expect(resAfter.body.checks.aiCircuitBreaker.healthy).toBe(false);
    });
  });

  describe('Concurrent Queue Claim & Atomic Race Prevention', () => {
    it('guarantees only one agent can accept a conversation during simultaneous claims', async () => {
      // Login customer to create conversation and request human
      const customerLogin = await request(app).post('/api/auth/login').send({
        email: 'customer@qassistly.dev',
        password: 'DemoOnly123!'
      });
      const customerToken = customerLogin.body.token as string;

      const createRes = await request(app)
        .post('/api/conversations')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ title: 'Race Condition Check', category: 'general' });
      const convId = createRes.body.conversation.id as string;

      // Request handoff so it enters WAITING_FOR_AGENT
      await request(app)
        .post(`/api/conversations/${convId}/handoff`)
        .set('Authorization', `Bearer ${customerToken}`);

      // Login Agent 1
      const agent1Login = await request(app).post('/api/auth/login').send({
        email: 'agent@qassistly.dev',
        password: 'DemoOnly123!'
      });
      const agent1Token = agent1Login.body.token as string;

      // Register and login Agent 2
      const agent2Email = `agent2-${Date.now()}@qassistly.dev`;
      const adminLogin = await request(app).post('/api/auth/login').send({
        email: 'admin@qassistly.dev',
        password: 'DemoOnly123!'
      });
      await request(app)
        .post('/api/admin/agents')
        .set('Authorization', `Bearer ${adminLogin.body.token}`)
        .send({ name: 'Agent Two', email: agent2Email, password: 'DemoOnly123!' });

      const agent2Login = await request(app).post('/api/auth/login').send({
        email: agent2Email,
        password: 'DemoOnly123!'
      });
      const agent2Token = agent2Login.body.token as string;

      // Simulate simultaneous acceptance race
      const [res1, res2] = await Promise.all([
        request(app).post(`/api/conversations/${convId}/accept`).set('Authorization', `Bearer ${agent1Token}`),
        request(app).post(`/api/conversations/${convId}/accept`).set('Authorization', `Bearer ${agent2Token}`)
      ]);

      const statuses = [res1.status, res2.status].sort();
      expect(statuses).toEqual([200, 409]);

      // Verify final conversation state is single-assigned
      const finalRes = await request(app)
        .get(`/api/conversations/${convId}`)
        .set('Authorization', `Bearer ${agent1Token}`);
      expect(finalRes.body.conversation.status).toBe('AGENT_ACTIVE');
      expect(['agent-1', res2.body?.conversation?.assignedAgentId ?? agent2Login.body.user.id]).toContain(finalRes.body.conversation.assignedAgentId);
    });
  });

  describe('Token Revocation & Logout Invalidation', () => {
    it('revokes JWT upon logout and denies subsequent authenticated requests', async () => {
      const login = await request(app).post('/api/auth/login').send({
        email: 'customer@qassistly.dev',
        password: 'DemoOnly123!'
      });
      const token = login.body.token as string;

      // Authorized access succeeds
      const check1 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(check1.status).toBe(200);

      // Logout to revoke token
      const logout = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${token}`);
      expect(logout.status).toBe(200);
      expect(logout.body.message).toBe('Logged out');

      // Subsequent access with same token must fail
      const check2 = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);
      expect(check2.status).toBe(401);
      expect(check2.body.error).toContain('revoked');
    });
  });

  describe('Route Not Found & Correlation Tracking', () => {
    it('returns structured 404 with correlation X-Request-Id header', async () => {
      const res = await request(app)
        .get('/api/invalid-nonexistent-endpoint')
        .set('X-Request-Id', 'test-req-12345');

      expect(res.status).toBe(404);
      expect(res.headers['x-request-id']).toBe('test-req-12345');
      expect(res.body.error).toBe('Endpoint not found');
      expect(res.body.requestId).toBe('test-req-12345');
    });
  });

  describe('Liveness and Readiness Probes', () => {
    it('returns 200 OK on /api/live with uptime and timestamp', async () => {
      const res = await request(app).get('/api/live');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('alive');
      expect(typeof res.body.uptimeSeconds).toBe('number');
      expect(res.body.timestamp).toBeDefined();
    });

    it('returns complete health statistics on /api/health', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.databaseMode).toBeDefined();
      expect(res.body.aiMode).toBeDefined();
    });
  });
});
