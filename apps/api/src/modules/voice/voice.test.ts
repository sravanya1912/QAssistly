import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../../app.js';
import { seedData } from '../../storage.js';
import { createConversation } from '../conversations/conversation.service.js';

describe('Voice & Telephony Integration', () => {
  let customerToken = '';
  let agentToken = '';

  beforeAll(async () => {
    await seedData();

    const customerLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'customer@qassistly.dev', password: 'DemoOnly123!' });
    customerToken = customerLogin.body.token as string;

    const agentLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'agent@qassistly.dev', password: 'DemoOnly123!' });
    agentToken = agentLogin.body.token as string;
  });

  it('processes a voice turn, grounds response in KB, and saves speech transcript', async () => {
    const conv = createConversation({
      customerId: 'customer-1',
      title: 'Voice session for business hours',
      category: 'general',
      channel: 'VOICE'
    });

    const res = await request(app)
      .post(`/api/voice/conversations/${conv.id}/turn`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ transcript: 'What are your business hours?' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.response).toContain('Monday through Friday');
    expect(res.body.customerMessage.content).toBe('What are your business hours?');
    expect(res.body.shouldEscalate).toBe(false);

    // Verify messages persisted
    const messagesRes = await request(app)
      .get(`/api/conversations/${conv.id}/messages`)
      .set('Authorization', `Bearer ${customerToken}`);

    expect(messagesRes.body.messages.length).toBeGreaterThanOrEqual(2);
    expect(messagesRes.body.messages[0].content).toBe('What are your business hours?');
  });

  it('automatically escalates to human agent when customer verbally asks for a person in voice call', async () => {
    const conv = createConversation({
      customerId: 'customer-1',
      title: 'Voice session with human escalation',
      category: 'general',
      channel: 'VOICE'
    });

    const res = await request(app)
      .post(`/api/voice/conversations/${conv.id}/turn`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ transcript: 'I want to speak with a human support agent' });

    expect(res.status).toBe(200);
    expect(res.body.shouldEscalate).toBe(true);
    expect(res.body.escalationReason).toContain('human');
    expect(conv.status).toBe('WAITING_FOR_AGENT');

    // Agent queue now has this conversation
    const queueRes = await request(app)
      .get('/api/agent/conversations')
      .set('Authorization', `Bearer ${agentToken}`);

    const item = queueRes.body.conversations.find((c: { id: string }) => c.id === conv.id);
    expect(item).toBeTruthy();
    expect(item.channel).toBe('VOICE');
  });

  it('returns valid TwiML XML for telephony IVR menu and routes appropriately', async () => {
    // 1. Root Menu
    const rootRes = await request(app)
      .post('/api/voice/telephony-webhook?action=menu')
      .send({ From: '+1234567890' });

    expect(rootRes.status).toBe(200);
    expect(rootRes.headers['content-type']).toContain('xml');
    expect(rootRes.text).toContain('<Response>');
    expect(rootRes.text).toContain('Welcome to QAssistly Customer Support');

    // 2. Option 1: AI Speech Assistant
    const aiRes = await request(app)
      .post('/api/voice/telephony-webhook?action=menu')
      .send({ Digits: '1' });

    expect(aiRes.text).toContain('You are now speaking with the QAssistly AI voice assistant');

    // 3. Option 2: Human Agent Queue
    const agentRes = await request(app)
      .post('/api/voice/telephony-webhook?action=menu')
      .send({ Digits: '2', From: '+15551234567' });

    expect(agentRes.text).toContain('Connecting you to our support queue');

    // Verify conversation was created in agent queue
    const queueRes = await request(app)
      .get('/api/agent/conversations')
      .set('Authorization', `Bearer ${agentToken}`);

    const phoneCall = queueRes.body.conversations.find((c: { title: string }) =>
      c.title.includes('+15551234567')
    );
    expect(phoneCall).toBeTruthy();
    expect(phoneCall.status).toBe('WAITING_FOR_AGENT');

    // 4. Option 3: Business Hours
    const hoursRes = await request(app)
      .post('/api/voice/telephony-webhook?action=menu')
      .send({ Digits: '3' });

    expect(hoursRes.text).toContain('Monday through Friday');

    // 5. Speech Query Processing
    const queryRes = await request(app)
      .post('/api/voice/telephony-webhook?action=ai-process')
      .send({ SpeechResult: 'How do I reset my password' });

    expect(queryRes.text).toContain('password');
  });

  it('provides public telephony configuration info', async () => {
    const res = await request(app).get('/api/voice/telephony-info');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('active');
    expect(res.body.telephonyGateway.phoneNumber).toContain('800');
    expect(res.body.telephonyGateway.webhookUrl).toContain('/api/voice/telephony-webhook');
  });

  it('handles natural multi-turn voice dialogue with order ID memory and conversational follow-up questions', async () => {
    const conv = createConversation({
      customerId: 'customer-1',
      title: 'Spoken order confirmation inquiry',
      category: 'orders',
      channel: 'VOICE'
    });

    // Turn 1: Customer explains problem naturally (payment deducted, no confirmation)
    const turn1 = await request(app)
      .post(`/api/voice/conversations/${conv.id}/turn`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ transcript: "Actually, I placed an order yesterday, but I haven't received any confirmation. The payment has already been deducted from my account." });

    expect(turn1.status).toBe(200);
    expect(turn1.body.success).toBe(true);
    expect(turn1.body.response).toContain('order ID');
    expect(turn1.body.response).toContain('payment');
    expect(turn1.body.shouldEscalate).toBe(false);

    // Turn 2: Customer provides Order ID "ORD12345"
    const turn2 = await request(app)
      .post(`/api/voice/conversations/${conv.id}/turn`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ transcript: 'Yes, it is ORD12345' });

    expect(turn2.status).toBe(200);
    expect(turn2.body.response).toContain('ORD12345');
    expect(turn2.body.response).toContain('human support team');

    // Turn 3: Customer asks to connect with human agent
    const turn3 = await request(app)
      .post(`/api/voice/conversations/${conv.id}/turn`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ transcript: 'Yes please connect me to an agent' });

    expect(turn3.status).toBe(200);
    expect(turn3.body.shouldEscalate).toBe(true);
    expect(conv.status).toBe('WAITING_FOR_AGENT');
  });

  it('generates structured AI issue notes, action items, and preserves transcript on voice-to-human handoff', async () => {
    const conv = createConversation({
      customerId: 'customer-1',
      title: 'Voice handoff with action items',
      category: 'orders',
      channel: 'VOICE'
    });

    await request(app)
      .post(`/api/voice/conversations/${conv.id}/turn`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ transcript: 'I was charged for order ORD99881 but got no receipt.' });

    await request(app)
      .post(`/api/voice/conversations/${conv.id}/turn`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ transcript: 'I need to speak to a person right now.' });

    // Agent accepts the conversation from queue
    const acceptRes = await request(app)
      .post(`/api/conversations/${conv.id}/accept`)
      .set('Authorization', `Bearer ${agentToken}`);
    expect(acceptRes.status).toBe(200);

    // Verify all messages are saved and accessible to assigned agent
    const historyRes = await request(app)
      .get(`/api/conversations/${conv.id}/messages`)
      .set('Authorization', `Bearer ${agentToken}`);

    expect(historyRes.status).toBe(200);
    const messages = historyRes.body.messages;

    // Both customer speech turns recorded
    expect(messages.some((m: { content: string; senderType: string }) => m.senderType === 'CUSTOMER' && m.content.includes('ORD99881'))).toBe(true);
    // AI speech turns recorded
    expect(messages.some((m: { senderType: string }) => m.senderType === 'AI')).toBe(true);
    // System handoff notice recorded
    expect(messages.some((m: { senderType: string }) => m.senderType === 'SYSTEM')).toBe(true);
    // Internal note with action items generated for the agent
    const internalNote = messages.find((m: { messageType: string }) => m.messageType === 'INTERNAL');
    expect(internalNote).toBeTruthy();
    expect(internalNote.content).toContain('ORD99881');
    expect(internalNote.content).toContain('Action Items');

    // Verify conversation summary preserved
    expect(conv.summary).toContain('ORD99881');
  });
});
