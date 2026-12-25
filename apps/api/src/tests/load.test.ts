import { describe, expect, it, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../app.js';
import { seedData } from '../storage.js';

interface LatencyStats {
  count: number;
  errors: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  avg: number;
}

function calculatePercentiles(durations: number[], errors: number): LatencyStats {
  durations.sort((a, b) => a - b);
  const count = durations.length;
  const p50 = count ? Math.round(durations[Math.floor(count * 0.5)]) : 0;
  const p95 = count ? Math.round(durations[Math.floor(count * 0.95)]) : 0;
  const p99 = count ? Math.round(durations[Math.floor(count * 0.99)]) : 0;
  const min = count ? Math.round(durations[0]) : 0;
  const max = count ? Math.round(durations[count - 1]) : 0;
  const avg = count ? Math.round(durations.reduce((sum, d) => sum + d, 0) / count) : 0;

  return { count, errors, p50, p95, p99, min, max, avg };
}

describe('Phase 10: Progressive Load Testing', () => {
  let customerToken = '';

  beforeAll(async () => {
    await seedData();
    // Warmup request
    await request(app).get('/api/health');
    const login = await request(app).post('/api/auth/login').send({
      email: 'customer@qassistly.dev',
      password: 'DemoOnly123!'
    });
    customerToken = login.body.token as string;
  });

  async function runBatch(concurrency: number, makeRequest: () => Promise<number>): Promise<LatencyStats> {
    const latencies: number[] = [];
    let errors = 0;

    const promises = Array.from({ length: concurrency }).map(async () => {
      const start = performance.now();
      try {
        const statusCode = await makeRequest();
        if (statusCode >= 400 && statusCode !== 404) {
          errors += 1;
        }
      } catch {
        errors += 1;
      } finally {
        latencies.push(performance.now() - start);
      }
    });

    await Promise.all(promises);
    return calculatePercentiles(latencies, errors);
  }

  it('handles 10 concurrent requests to public and health endpoints with p95 < 200ms and 0% errors', async () => {
    const stats = await runBatch(10, async () => {
      const res = await request(app).get('/api/health');
      return res.status;
    });

    expect(stats.errors).toBe(0);
    expect(stats.p95).toBeLessThan(200);
  });

  it('handles 25 concurrent requests to knowledge search with p95 < 350ms and 0% errors', async () => {
    const stats = await runBatch(25, async () => {
      const res = await request(app).get('/api/knowledge/search?q=password');
      return res.status;
    });

    expect(stats.errors).toBe(0);
    expect(stats.p95).toBeLessThan(350);
  });

  it('handles 50 concurrent requests to readiness probe with p95 < 1000ms and 0% errors', async () => {
    const stats = await runBatch(50, async () => {
      const res = await request(app).get('/api/ready');
      return res.status;
    });

    expect(stats.errors).toBe(0);
    expect(stats.p95).toBeLessThan(1000);
  });

  it('handles 30 concurrent authenticated conversation list requests with p95 < 500ms and 0% errors', async () => {
    const stats = await runBatch(30, async () => {
      const res = await request(app)
        .get('/api/conversations')
        .set('Authorization', `Bearer ${customerToken}`);
      return res.status;
    });

    expect(stats.errors).toBe(0);
    expect(stats.p95).toBeLessThan(500);
  });
});
