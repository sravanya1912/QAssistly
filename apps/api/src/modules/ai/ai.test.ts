import { beforeAll, describe, expect, it } from 'vitest';
import { classifyIntent } from './intent.service.js';
import { analyzeSentiment } from './sentiment.service.js';
import { processSupportRequest } from './ai.service.js';
import { shouldEscalate } from './escalation.service.js';
import { seedData } from '../../storage.js';

describe('AI services', () => {
  beforeAll(async () => {
    await seedData();
  });
  it('classifies password reset queries', () => {
    expect(classifyIntent('I forgot my password and need to reset it').intent).toBe('PASSWORD_RESET');
  });

  it('detects repeated frustration signals as highly frustrated', () => {
    expect(analyzeSentiment('This is terrible and I am frustrated').sentiment).toBe('HIGHLY_FRUSTRATED');
  });

  it('returns grounded responses for support requests', async () => {
    const result = await processSupportRequest('I need help with my password reset', 'general');
    expect(result.intent.intent).toBe('PASSWORD_RESET');
    expect(result.response.length).toBeGreaterThan(0);
  });

  it('escalates explicit requests for a person and unsupported questions', async () => {
    expect(shouldEscalate('Please let me talk to a human').shouldEscalate).toBe(true);
    await expect(processSupportRequest('Can you tell me my private order status?')).resolves.toMatchObject({ shouldEscalate: true });
  });

  it('recognizes greetings without escalating to human queue', async () => {
    const greeting = await processSupportRequest('Hello, good morning!');
    expect(greeting.intent.intent).toBe('GREETING');
    expect(greeting.shouldEscalate).toBe(false);
    expect(greeting.response.toLowerCase()).toContain('welcome to qassistly');
  });

  it('maintains context across follow-up queries using conversation history', async () => {
    const history = [
      { senderType: 'CUSTOMER', content: 'How do I reset my password?' },
      { senderType: 'AI', content: 'Open sign-in, choose Forgot Password and enter your email.' }
    ];
    const followUp = await processSupportRequest('What if the email does not arrive?', 'general', history);
    expect(followUp.articleCount).toBeGreaterThan(0);
    expect(followUp.response.toLowerCase()).toMatch(/spam/);
  });
});
