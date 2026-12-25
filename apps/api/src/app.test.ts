import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from './app.js';
import { inMemoryStore, seedData } from './storage.js';
import { assignConversation, createConversation, escalateConversation, updateConversationStatus } from './modules/conversations/conversation.service.js';
import * as persistence from './persistence/mongo.js';

describe('support API integration', () => {
  beforeAll(async () => {
    await seedData();
  }, 30000);

  it('registers customers with a hashed password and issues an authenticated session', async () => {
    const email = `customer-${Date.now()}@example.test`;
    const registered = await request(app).post('/api/auth/register').send({ name: 'Test Customer', email, password: 'TestPassword123!' });
    expect(registered.status).toBe(201);
    expect(registered.body.user.role).toBe('CUSTOMER');
    const user = inMemoryStore.users.find((entry) => entry.email === email);
    expect(user?.passwordHash).not.toBe('TestPassword123!');
    expect(user?.passwordHash.startsWith('$argon2')).toBe(true);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'TestPassword123!' });
    expect(login.status).toBe(200);
    expect(login.body.token).toEqual(expect.any(String));
  });

  it('persists a customer chat, returns grounded FAQ content and protects ownership', async () => {
    const login = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    const token = login.body.token as string;
    const created = await request(app).post('/api/conversations').set('Authorization', `Bearer ${token}`).send({ title: 'Business hours', category: 'general' });
    expect(created.status).toBe(201);
    const conversationId = created.body.conversation.id as string;
    const sent = await request(app).post(`/api/conversations/${conversationId}/messages`).set('Authorization', `Bearer ${token}`).send({ content: 'What are your business hours?' });
    expect(sent.status).toBe(201);
    const history = await request(app).get(`/api/conversations/${conversationId}/messages`).set('Authorization', `Bearer ${token}`);
    expect(history.body.messages).toHaveLength(2);
    expect(history.body.messages[1].senderType).toBe('AI');
    expect(history.body.messages[1].content).toContain('Monday through Friday');

    const other = await request(app).post('/api/auth/register').send({
      name: 'Other Customer', email: `other-${Date.now()}@example.test`, password: 'OtherPassword123!'
    });
    const forbidden = await request(app).get(`/api/conversations/${conversationId}`).set('Authorization', `Bearer ${other.body.token}`);
    expect(forbidden.status).toBe(403);
  });

  it('does not claim an agent is assigned when nobody is online', async () => {
    inMemoryStore.connectedAgentIds.clear();
    const login = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    const token = login.body.token as string;
    const created = await request(app).post('/api/conversations').set('Authorization', `Bearer ${token}`).send({ title: 'Need a person', category: 'general' });
    const result = await request(app).post(`/api/conversations/${created.body.conversation.id}/handoff`).set('Authorization', `Bearer ${token}`);
    expect(result.status).toBe(200);
    expect(result.body.conversation.status).toBe('WAITING_FOR_AGENT');
    expect(result.body.conversation.assignedAgentId).toBeNull();
  });

  it('assigns and resolves a human handoff, and rejects duplicate queue claims', async () => {
    inMemoryStore.connectedAgentIds.add('agent-1');
    try {
      const customer = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
      const created = await request(app).post('/api/conversations').set('Authorization', `Bearer ${customer.body.token}`).send({ title: 'Need account help', category: 'general' });
      const handedOff = await request(app).post(`/api/conversations/${created.body.conversation.id}/handoff`).set('Authorization', `Bearer ${customer.body.token}`);
      expect(handedOff.body.conversation.status).toBe('WAITING_FOR_AGENT');
      expect(handedOff.body.conversation.assignedAgentId).toBeNull();

      const agent = await request(app).post('/api/auth/login').send({ email: 'agent@qassistly.dev', password: 'DemoOnly123!' });
      const accepted = await request(app).post(`/api/conversations/${created.body.conversation.id}/accept`).set('Authorization', `Bearer ${agent.body.token}`);
      expect(accepted.body.conversation.status).toBe('AGENT_ACTIVE');
      expect(inMemoryStore.messages.some((message) => message.conversationId === created.body.conversation.id && message.content === 'A support agent has accepted your conversation.')).toBe(true);
      const reply = await request(app).post(`/api/conversations/${created.body.conversation.id}/messages`).set('Authorization', `Bearer ${agent.body.token}`).send({ content: 'I can help with that.' });
      expect(reply.status).toBe(201);
      const resolved = await request(app).patch(`/api/conversations/${created.body.conversation.id}/status`).set('Authorization', `Bearer ${agent.body.token}`).send({ status: 'RESOLVED' });
      expect(resolved.body.conversation.status).toBe('RESOLVED');
      const feedback = await request(app)
        .post(`/api/conversations/${created.body.conversation.id}/feedback`)
        .set('Authorization', `Bearer ${customer.body.token}`)
        .send({ rating: 5, comment: 'The agent explained the next step.' });
      expect(feedback.status).toBe(201);
      const duplicateFeedback = await request(app)
        .post(`/api/conversations/${created.body.conversation.id}/feedback`)
        .set('Authorization', `Bearer ${customer.body.token}`)
        .send({ rating: 4 });
      expect(duplicateFeedback.status).toBe(409);

      inMemoryStore.connectedAgentIds.delete('agent-1');
      const waiting = createConversation({ customerId: 'customer-1', title: 'A separate queue item', category: 'general' });
      expect(escalateConversation(waiting.id, 'Test reason')?.status).toBe('WAITING_FOR_AGENT');
      inMemoryStore.connectedAgentIds.add('agent-1');
      const winner = assignConversation(waiting.id, 'agent-1');
      const duplicate = assignConversation(waiting.id, 'agent-1');
      expect(winner?.assignedAgentId).toBe('agent-1');
      expect(duplicate).toBeNull();
      const invalid = createConversation({ customerId: 'customer-1', title: 'Invalid transition', category: 'general' });
      expect(() => updateConversationStatus(invalid.id, 'AGENT_ACTIVE')).toThrow('Invalid conversation status transition');
    } finally {
      inMemoryStore.connectedAgentIds.delete('agent-1');
    }
  });

  it('enforces role checks and validates message bodies', async () => {
    const customer = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    const invalidCredentials = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'IncorrectPassword123!' });
    expect(invalidCredentials.status).toBe(401);
    const forbidden = await request(app).get('/api/admin/analytics').set('Authorization', `Bearer ${customer.body.token}`);
    expect(forbidden.status).toBe(403);
    const invalid = await request(app).post('/api/conversations').set('Authorization', `Bearer ${customer.body.token}`).send({ title: 'x' });
    expect(invalid.status).toBe(400);
  });

  it('keeps internal notes out of customer history and limits their socket event to the assigned agent', async () => {
    const customer = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    const created = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${customer.body.token}`)
      .send({ title: 'Private note test', category: 'general' });
    const conversationId = created.body.conversation.id as string;
    const handoff = await request(app)
      .post(`/api/conversations/${conversationId}/handoff`)
      .set('Authorization', `Bearer ${customer.body.token}`);
    expect(handoff.status).toBe(200);
    inMemoryStore.connectedAgentIds.add('agent-1');

    try {
      const agent = await request(app).post('/api/auth/login').send({ email: 'agent@qassistly.dev', password: 'DemoOnly123!' });
      const accepted = await request(app)
        .post(`/api/conversations/${conversationId}/accept`)
        .set('Authorization', `Bearer ${agent.body.token}`);
      expect(accepted.status).toBe(200);

      const socketEvents: Array<{ room: string; event: string }> = [];
      app.set('io', {
        to(room: string) {
          return { emit(event: string) { socketEvents.push({ room, event }); } };
        }
      });

      const note = await request(app)
        .post(`/api/conversations/${conversationId}/notes`)
        .set('Authorization', `Bearer ${agent.body.token}`)
        .send({ content: 'Private agent-only context' });
      expect(note.status).toBe(201);
      expect(socketEvents).toContainEqual({ room: 'agent:agent-1', event: 'internal-note' });
      expect(socketEvents).not.toContainEqual({ room: 'agents', event: 'internal-note' });

      const customerHistory = await request(app)
        .get(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${customer.body.token}`);
      expect(customerHistory.body.messages).not.toContainEqual(expect.objectContaining({ content: 'Private agent-only context' }));

      const agentHistory = await request(app)
        .get(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${agent.body.token}`);
      expect(agentHistory.body.messages).toContainEqual(expect.objectContaining({ content: 'Private agent-only context', messageType: 'INTERNAL' }));
    } finally {
      inMemoryStore.connectedAgentIds.delete('agent-1');
      app.set('io', undefined);
    }
  });

  it('does not acknowledge a mutation when MongoDB persistence fails', async () => {
    const customer = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    const connected = vi.spyOn(persistence, 'isMongoConnected').mockReturnValue(true);
    const write = vi.spyOn(persistence, 'persistStore').mockRejectedValueOnce(new Error('simulated database failure'));

    try {
      const response = await request(app)
        .post('/api/conversations')
        .set('Authorization', `Bearer ${customer.body.token}`)
        .send({ title: 'Persistence failure case', category: 'general' });
      expect(response.status).toBe(503);
      expect(response.body.error).toBe('Your changes could not be saved. Please retry.');
      expect(write).toHaveBeenCalledOnce();
    } finally {
      connected.mockRestore();
      write.mockRestore();
    }
  });

  it('applies inclusive UTC analytics dates and rejects an inverted range', async () => {
    const admin = await request(app).post('/api/auth/login').send({ email: 'admin@qassistly.dev', password: 'DemoOnly123!' });
    const futureRange = await request(app)
      .get('/api/admin/analytics?from=2999-01-01&to=2999-01-31')
      .set('Authorization', `Bearer ${admin.body.token}`);
    expect(futureRange.status).toBe(200);
    expect(futureRange.body.metrics.totalConversations).toBe(0);

    const inverted = await request(app)
      .get('/api/admin/analytics?from=2026-02-01&to=2026-01-31')
      .set('Authorization', `Bearer ${admin.body.token}`);
    expect(inverted.status).toBe(400);
  });

  it('executes the full main customer-to-agent lifecycle journey end-to-end', async () => {
    // 1. CUSTOMER LOGIN
    const customerLogin = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    expect(customerLogin.status).toBe(200);
    const customerToken = customerLogin.body.token as string;

    // 2. CREATE CONVERSATION
    const createRes = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ title: 'Full journey test conversation', category: 'general' });
    expect(createRes.status).toBe(201);
    const conversationId = createRes.body.conversation.id as string;
    expect(createRes.body.conversation.status).toBe('AI_ACTIVE');

    // 3. AI RESPONSE (grounded in KB)
    const msgRes = await request(app)
      .post(`/api/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ content: 'What are your support business hours?' });
    expect(msgRes.status).toBe(201);

    const historyAfterAi = await request(app)
      .get(`/api/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(historyAfterAi.status).toBe(200);
    expect(historyAfterAi.body.messages.length).toBeGreaterThanOrEqual(2);
    const aiMsg = historyAfterAi.body.messages.find((m: { senderType: string }) => m.senderType === 'AI');
    expect(aiMsg).toBeDefined();
    expect(aiMsg.content).toContain('Monday through Friday');

    // 4. REQUEST HUMAN AGENT
    const handoffRes = await request(app)
      .post(`/api/conversations/${conversationId}/handoff`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(handoffRes.status).toBe(200);
    expect(handoffRes.body.conversation.status).toBe('WAITING_FOR_AGENT');
    expect(handoffRes.body.conversation.assignedAgentId).toBeNull();

    // 5. AGENT ACCEPTS
    inMemoryStore.connectedAgentIds.add('agent-1');
    try {
      const agentLogin = await request(app).post('/api/auth/login').send({ email: 'agent@qassistly.dev', password: 'DemoOnly123!' });
      expect(agentLogin.status).toBe(200);
      const agentToken = agentLogin.body.token as string;

      const acceptRes = await request(app)
        .post(`/api/conversations/${conversationId}/accept`)
        .set('Authorization', `Bearer ${agentToken}`);
      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.conversation.status).toBe('AGENT_ACTIVE');
      expect(acceptRes.body.conversation.assignedAgentId).toBe('agent-1');

      // 6. AGENT REPLIES
      const agentReplyRes = await request(app)
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ content: 'Hello! I am your support agent. I have reviewed your question and am happy to help.' });
      expect(agentReplyRes.status).toBe(201);

      // 7. CUSTOMER RECEIVES REPLY & SENDS FOLLOW-UP
      const customerCheck = await request(app)
        .get(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(customerCheck.status).toBe(200);
      const agentMsgReceived = customerCheck.body.messages.find(
        (m: { senderType: string; content: string }) => m.senderType === 'AGENT' && m.content.includes('happy to help')
      );
      expect(agentMsgReceived).toBeDefined();

      const customerFollowup = await request(app)
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ content: 'Everything is clear now, thank you!' });
      expect(customerFollowup.status).toBe(201);

      // 8. AGENT RESOLVES
      const resolveRes = await request(app)
        .patch(`/api/conversations/${conversationId}/status`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ status: 'RESOLVED' });
      expect(resolveRes.status).toBe(200);
      expect(resolveRes.body.conversation.status).toBe('RESOLVED');
      expect(resolveRes.body.conversation.resolvedAt).toBeDefined();

      // Verified: agent cannot reply after resolution
      const postResolutionReply = await request(app)
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${agentToken}`)
        .send({ content: 'Trying to reply after resolution.' });
      expect(postResolutionReply.status).toBe(409);

      // 9. CUSTOMER SUBMITS FEEDBACK
      const feedbackRes = await request(app)
        .post(`/api/conversations/${conversationId}/feedback`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ rating: 5, comment: 'Exceptional and clear assistance.' });
      expect(feedbackRes.status).toBe(201);
      expect(feedbackRes.body.feedback.rating).toBe(5);

      // Verify conversation details now return feedback
      const finalConv = await request(app)
        .get(`/api/conversations/${conversationId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(finalConv.status).toBe(200);
      expect(finalConv.body.feedback).toBeDefined();
      expect(finalConv.body.feedback.rating).toBe(5);
    } finally {
      inMemoryStore.connectedAgentIds.delete('agent-1');
    }
  });

  it('supports agent transfer and enforces access restrictions on transferred agent', async () => {
    const customerLogin = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    const customerToken = customerLogin.body.token as string;

    const conv = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ title: 'Transfer test conversation', category: 'general' });
    const conversationId = conv.body.conversation.id as string;

    await request(app).post(`/api/conversations/${conversationId}/handoff`).set('Authorization', `Bearer ${customerToken}`);

    // Create a second agent
    const adminLogin = await request(app).post('/api/auth/login').send({ email: 'admin@qassistly.dev', password: 'DemoOnly123!' });
    const agent2Email = `agent-transfer-${Date.now()}@qassistly.dev`;
    const agent2Res = await request(app)
      .post('/api/admin/agents')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({ name: 'Agent Two', email: agent2Email, password: 'DemoOnly123!' });
    expect(agent2Res.status).toBe(201);
    const agent2Id = agent2Res.body.user.id as string;

    inMemoryStore.connectedAgentIds.add('agent-1');
    inMemoryStore.connectedAgentIds.add(agent2Id);

    try {
      const agent1Login = await request(app).post('/api/auth/login').send({ email: 'agent@qassistly.dev', password: 'DemoOnly123!' });
      const agent1Token = agent1Login.body.token as string;
      const agent2Login = await request(app).post('/api/auth/login').send({ email: agent2Email, password: 'DemoOnly123!' });
      const agent2Token = agent2Login.body.token as string;

      // Agent 1 accepts
      await request(app).post(`/api/conversations/${conversationId}/accept`).set('Authorization', `Bearer ${agent1Token}`);

      // Agent 1 transfers to Agent 2
      const transferRes = await request(app)
        .post(`/api/conversations/${conversationId}/transfer`)
        .set('Authorization', `Bearer ${agent1Token}`)
        .send({ agentId: agent2Id });
      expect(transferRes.status).toBe(200);
      expect(transferRes.body.conversation.assignedAgentId).toBe(agent2Id);

      // Agent 1 is now forbidden from messaging or modifying
      const agent1TryReply = await request(app)
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${agent1Token}`)
        .send({ content: 'Agent 1 attempting to message after transfer' });
      expect(agent1TryReply.status).toBe(403);

      // Agent 2 can message successfully
      const agent2Reply = await request(app)
        .post(`/api/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${agent2Token}`)
        .send({ content: 'Agent 2 took over the conversation successfully.' });
      expect(agent2Reply.status).toBe(201);
    } finally {
      inMemoryStore.connectedAgentIds.delete('agent-1');
      inMemoryStore.connectedAgentIds.delete(agent2Id);
    }
  });

  it('verifies admin knowledge article publishing, retrieval, and archival lifecycle', async () => {
    const adminLogin = await request(app).post('/api/auth/login').send({ email: 'admin@qassistly.dev', password: 'DemoOnly123!' });
    const adminToken = adminLogin.body.token as string;

    const uniqueKeyword = `specialservice${Date.now()}`;
    const articleRes = await request(app)
      .post('/api/knowledge')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Custom VIP Service FAQ',
        category: 'SERVICES',
        content: `VIP services include concierge onboarding and personal representative assistance using keyword ${uniqueKeyword}.`,
        keywords: [uniqueKeyword, 'concierge'],
        status: 'PUBLISHED'
      });
    expect(articleRes.status).toBe(201);
    const articleId = articleRes.body.article.id as string;

    // Search returns the newly published article
    const searchRes = await request(app).get(`/api/knowledge/search?q=${uniqueKeyword}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.articles.some((a: { id: string }) => a.id === articleId)).toBe(true);

    // AI chat retrieves it
    const customerLogin = await request(app).post('/api/auth/login').send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    const customerToken = customerLogin.body.token as string;
    const conv = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ title: 'VIP question', category: 'general' });
    const convId = conv.body.conversation.id as string;

    const chatRes = await request(app)
      .post(`/api/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ content: `Tell me about the ${uniqueKeyword} details` });
    expect(chatRes.status).toBe(201);

    const history = await request(app).get(`/api/conversations/${convId}/messages`).set('Authorization', `Bearer ${customerToken}`);
    const aiReply = history.body.messages.find((m: { senderType: string }) => m.senderType === 'AI');
    expect(aiReply.content.toLowerCase()).toContain('concierge onboarding');

    // Admin archives the article
    const archiveRes = await request(app)
      .patch(`/api/knowledge/${articleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ARCHIVED' });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.article.status).toBe('ARCHIVED');

    // Search no longer returns the archived article
    const searchAfterArchive = await request(app).get(`/api/knowledge/search?q=${uniqueKeyword}`);
    expect(searchAfterArchive.body.articles.some((a: { id: string }) => a.id === articleId)).toBe(false);
  });
});
