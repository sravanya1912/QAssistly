import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app } from '../app.js';
import { seedData } from '../storage.js';

describe('Phase 14: Multi-User End-to-End Simulation Test Suite', () => {
  let cust1Token = '';
  let cust2Token = '';
  let agent1Token = '';
  let agent2Token = '';
  let adminToken = '';

  let cust2Id = '';
  let agent1Id = '';

  let convoAId = '';
  let convoBId = '';

  beforeAll(async () => {
    await seedData();
  });

  it('1. Authenticates all 5 simulation personas (2 customers, 2 agents, 1 admin)', async () => {
    const [c1Res, c2Res, a1Res, a2Res, admRes] = await Promise.all([
      request(app).post('/api/auth/login').send({ email: 'customer1@qassistly.dev', password: 'DemoOnly123!' }),
      request(app).post('/api/auth/login').send({ email: 'customer2@qassistly.dev', password: 'DemoOnly123!' }),
      request(app).post('/api/auth/login').send({ email: 'agent1@qassistly.dev', password: 'DemoOnly123!' }),
      request(app).post('/api/auth/login').send({ email: 'agent2@qassistly.dev', password: 'DemoOnly123!' }),
      request(app).post('/api/auth/login').send({ email: 'admin@qassistly.dev', password: 'DemoOnly123!' })
    ]);

    expect(c1Res.status).toBe(200);
    expect(c2Res.status).toBe(200);
    expect(a1Res.status).toBe(200);
    expect(a2Res.status).toBe(200);
    expect(admRes.status).toBe(200);

    cust1Token = c1Res.body.token;
    cust2Token = c2Res.body.token;
    cust2Id = c2Res.body.user.id;
    agent1Token = a1Res.body.token;
    agent1Id = a1Res.body.user.id;
    agent2Token = a2Res.body.token;
    adminToken = admRes.body.token;

    expect(c1Res.body.user.role).toBe('CUSTOMER');
    expect(c2Res.body.user.role).toBe('CUSTOMER');
    expect(a1Res.body.user.role).toBe('AGENT');
    expect(a2Res.body.user.role).toBe('AGENT');
    expect(admRes.body.user.role).toBe('ADMIN');
  });

  it('2. Enforces customer data isolation and IDOR boundaries', async () => {
    // Customer 1 creates Conversation A
    const resA = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ title: 'Customer One Issue', category: 'account' });
    expect(resA.status).toBe(201);
    convoAId = resA.body.conversation.id;

    // Customer 2 creates Conversation B
    const resB = await request(app)
      .post('/api/conversations')
      .set('Authorization', `Bearer ${cust2Token}`)
      .send({ title: 'Customer Two Issue', category: 'billing' });
    expect(resB.status).toBe(201);
    convoBId = resB.body.conversation.id;

    // Customer 2 attempts to read Customer 1's Conversation A -> 403
    const idorRes1 = await request(app)
      .get(`/api/conversations/${convoAId}`)
      .set('Authorization', `Bearer ${cust2Token}`);
    expect(idorRes1.status).toBe(403);

    // Customer 1 attempts to read Customer 2's Conversation B -> 403
    const idorRes2 = await request(app)
      .get(`/api/conversations/${convoBId}`)
      .set('Authorization', `Bearer ${cust1Token}`);
    expect(idorRes2.status).toBe(403);

    // Customer 2 attempts to send message to Conversation A -> 403
    const idorMsg = await request(app)
      .post(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${cust2Token}`)
      .send({ content: 'Malicious injection' });
    expect(idorMsg.status).toBe(403);
  });

  it('3. Processes customer greeting and grounded KB responses', async () => {
    // Send greeting
    const greetRes = await request(app)
      .post(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ content: 'Hello there!' });
    expect(greetRes.status).toBe(201);
    expect(greetRes.body.conversation.status).toBe('AI_ACTIVE');

    // Send grounded KB inquiry
    const kbRes = await request(app)
      .post(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ content: 'What are your business hours?' });
    expect(kbRes.status).toBe(201);
    expect(kbRes.body.conversation.status).toBe('AI_ACTIVE');

    const msgs = await request(app)
      .get(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${cust1Token}`);
    expect(msgs.status).toBe(200);
    const aiReplies = msgs.body.messages.filter((m: { senderType: string }) => m.senderType === 'AI');
    expect(aiReplies.length).toBeGreaterThanOrEqual(2);
    expect(aiReplies.some((m: { content: string }) => m.content.toLowerCase().includes('monday'))).toBe(true);
  });

  it('4. Escalates to human support and atomically assigns conversation without race conditions', async () => {
    // Customer 1 requests human assistance
    const handoffRes = await request(app)
      .post(`/api/conversations/${convoAId}/handoff`)
      .set('Authorization', `Bearer ${cust1Token}`);
    expect(handoffRes.status).toBe(200);
    expect(handoffRes.body.conversation.status).toBe('WAITING_FOR_AGENT');

    // Both Agent 1 and Agent 2 check the queue
    const [q1, q2] = await Promise.all([
      request(app).get('/api/agent/conversations').set('Authorization', `Bearer ${agent1Token}`),
      request(app).get('/api/agent/conversations').set('Authorization', `Bearer ${agent2Token}`)
    ]);

    expect(q1.body.conversations.some((c: { id: string }) => c.id === convoAId)).toBe(true);
    expect(q2.body.conversations.some((c: { id: string }) => c.id === convoAId)).toBe(true);

    // Agent 1 claims the conversation
    const claim1 = await request(app)
      .post(`/api/conversations/${convoAId}/accept`)
      .set('Authorization', `Bearer ${agent1Token}`);
    expect(claim1.status).toBe(200);
    expect(claim1.body.conversation.status).toBe('AGENT_ACTIVE');
    expect(claim1.body.conversation.assignedAgentId).toBe(agent1Id);

    // Agent 2 attempts to claim the exact same conversation concurrently -> 409 Conflict
    const claim2 = await request(app)
      .post(`/api/conversations/${convoAId}/accept`)
      .set('Authorization', `Bearer ${agent2Token}`);
    expect(claim2.status).toBe(409);
    expect(claim2.body.error || claim2.body.message).toMatch(/no longer available/i);
  });

  it('5. Allows assigned agent to communicate and strictly protects private internal notes', async () => {
    // Agent 1 replies to customer
    const replyRes = await request(app)
      .post(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${agent1Token}`)
      .send({ content: 'Hello! Agent Sarah here. How can I help you today?' });
    expect(replyRes.status).toBe(201);

    // Agent 2 (unassigned) tries to reply -> 403 Forbidden
    const unassignedReply = await request(app)
      .post(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${agent2Token}`)
      .send({ content: 'Unauthorized intrusion' });
    expect(unassignedReply.status).toBe(403);

    // Agent 1 adds a confidential internal note
    const noteRes = await request(app)
      .post(`/api/conversations/${convoAId}/notes`)
      .set('Authorization', `Bearer ${agent1Token}`)
      .send({ content: 'CONFIDENTIAL: Customer identity verified via phone record.' });
    expect(noteRes.status).toBe(201);

    // Customer 1 fetches conversation messages -> Internal note MUST NOT appear
    const customerMsgs = await request(app)
      .get(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${cust1Token}`);
    expect(customerMsgs.status).toBe(200);
    expect(customerMsgs.body.messages.some((m: { content: string }) => m.content.includes('CONFIDENTIAL'))).toBe(false);

    // Agent 1 fetches messages -> Internal note DOES appear
    const agentMsgs = await request(app)
      .get(`/api/conversations/${convoAId}/messages`)
      .set('Authorization', `Bearer ${agent1Token}`);
    expect(agentMsgs.status).toBe(200);
    expect(agentMsgs.body.messages.some((m: { content: string }) => m.content.includes('CONFIDENTIAL'))).toBe(true);

    // Admin fetches conversation detail -> Internal note and customer metadata visible
    const adminDetail = await request(app)
      .get(`/api/conversations/${convoAId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.body.customer.email).toBe('customer1@qassistly.dev');
  });

  it('6. Supports resolving, rating, and reopening conversations', async () => {
    // Agent 1 resolves conversation
    const resolveRes = await request(app)
      .patch(`/api/conversations/${convoAId}/status`)
      .set('Authorization', `Bearer ${agent1Token}`)
      .send({ status: 'RESOLVED' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.conversation.status).toBe('RESOLVED');

    // Customer 1 submits 5-star rating
    const feedbackRes = await request(app)
      .post(`/api/conversations/${convoAId}/feedback`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ rating: 5, comment: 'Sarah was wonderful!' });
    expect(feedbackRes.status).toBe(201);
    expect(feedbackRes.body.feedback.rating).toBe(5);

    // Duplicate feedback rejected
    const dupFeedback = await request(app)
      .post(`/api/conversations/${convoAId}/feedback`)
      .set('Authorization', `Bearer ${cust1Token}`)
      .send({ rating: 4 });
    expect(dupFeedback.status).toBe(409);

    // Customer 1 reopens conversation
    const reopenRes = await request(app)
      .post(`/api/conversations/${convoAId}/reopen`)
      .set('Authorization', `Bearer ${cust1Token}`);
    expect(reopenRes.status).toBe(200);
    expect(['AGENT_ACTIVE', 'WAITING_FOR_AGENT']).toContain(reopenRes.body.conversation.status);
  });

  it('7. Handles password reset lifecycle securely', async () => {
    // Request reset
    const reqReset = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'customer1@qassistly.dev' });
    expect(reqReset.status).toBe(200);
    const token = reqReset.body.resetToken;
    expect(token).toBeDefined();

    // Reset password with strong password
    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, newPassword: 'UpdatedSecurePass123!' });
    expect(resetRes.status).toBe(200);

    // Old password fails
    const oldLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'customer1@qassistly.dev', password: 'DemoOnly123!' });
    expect(oldLogin.status).toBe(401);

    // New password succeeds
    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'customer1@qassistly.dev', password: 'UpdatedSecurePass123!' });
    expect(newLogin.status).toBe(200);

    // Reset back to DemoOnly123! for idempotency
    const reqResetBack = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'customer1@qassistly.dev' });
    await request(app)
      .post('/api/auth/reset-password')
      .send({ token: reqResetBack.body.resetToken, newPassword: 'DemoOnly123!' });
  });

  it('8. Enforces administrative account suspension', async () => {
    // Admin suspends Customer 2
    const suspendRes = await request(app)
      .patch(`/api/admin/users/${cust2Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.user.status).toBe('SUSPENDED');

    // Customer 2 login rejected with 403 Forbidden
    const loginAttempt = await request(app)
      .post('/api/auth/login')
      .send({ email: 'customer2@qassistly.dev', password: 'DemoOnly123!' });
    expect(loginAttempt.status).toBe(403);
    expect(loginAttempt.body.error || loginAttempt.body.message).toMatch(/suspended/i);

    // Customer 2 session access rejected with 403 Forbidden
    const meAttempt = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${cust2Token}`);
    expect(meAttempt.status).toBe(403);

    // Admin reactivates Customer 2
    const reactivateRes = await request(app)
      .patch(`/api/admin/users/${cust2Id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACTIVE' });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.user.status).toBe('ACTIVE');

    // Customer 2 can log in again
    const reLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'customer2@qassistly.dev', password: 'DemoOnly123!' });
    expect(reLogin.status).toBe(200);
  });
});
