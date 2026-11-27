import argon2 from 'argon2';
import type { ConversationRecord, FeedbackRecord, KnowledgeArticleRecord, MessageRecord, UserRecord } from './types.js';

const store = {
  users: [] as UserRecord[],
  conversations: [] as ConversationRecord[],
  messages: [] as MessageRecord[],
  knowledge: [] as KnowledgeArticleRecord[],
  feedback: [] as FeedbackRecord[],
  connectedAgentIds: new Set<string>()
};

export const inMemoryStore = store;

export async function seedData() {
  if (process.env.NODE_ENV === 'production') return;

  const now = new Date().toISOString();
  const demoPassword = 'DemoOnly123!';
  const defaultHash = await argon2.hash(demoPassword);

  const defaultUsers: UserRecord[] = [
    {
      id: 'admin-1',
      name: 'System Admin',
      email: 'admin@qassistly.dev',
      passwordHash: defaultHash,
      role: 'ADMIN',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'agent-1',
      name: 'Agent Smith',
      email: 'agent@qassistly.dev',
      passwordHash: defaultHash,
      role: 'AGENT',
      status: 'ACTIVE',
      available: true,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'agent-2',
      name: 'Agent Sarah',
      email: 'agent1@qassistly.dev',
      passwordHash: defaultHash,
      role: 'AGENT',
      status: 'ACTIVE',
      available: true,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'agent-3',
      name: 'Agent Marcus',
      email: 'agent2@qassistly.dev',
      passwordHash: defaultHash,
      role: 'AGENT',
      status: 'ACTIVE',
      available: true,
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'customer-1',
      name: 'Demo Customer',
      email: 'customer@qassistly.dev',
      passwordHash: defaultHash,
      role: 'CUSTOMER',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'customer-2',
      name: 'Customer One',
      email: 'customer1@qassistly.dev',
      passwordHash: defaultHash,
      role: 'CUSTOMER',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'customer-3',
      name: 'Customer Two',
      email: 'customer2@qassistly.dev',
      passwordHash: defaultHash,
      role: 'CUSTOMER',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now
    }
  ];

  for (const user of defaultUsers) {
    if (!store.users.some((existing) => existing.email.toLowerCase() === user.email.toLowerCase())) {
      store.users.push(user);
    }
  }

  if (store.knowledge.length === 0) {
    store.knowledge.push(
      {
        id: 'kb-1',
      title: 'Password reset guidance',
      category: 'ACCOUNT',
      content: 'To reset your password, open the sign-in page and choose “Forgot password”. Enter the email address on your account and follow the secure reset link sent to your inbox. If the email does not arrive, check your spam folder or ask a support agent for help.',
      keywords: ['password', 'reset', 'signin', 'login', 'forgot', 'change', 'account', 'access', 'email'],
      status: 'PUBLISHED',
      authorId: 'admin-1',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'kb-2',
      title: 'Order tracking help',
      category: 'ORDERS',
      content: 'QAssistly is a demonstration and is not connected to an order-management system, so it cannot look up an individual order or shipment. For a real order update, sign in to the retailer account and open its Orders page, or contact the retailer support team with your order number.',
      keywords: ['order', 'tracking', 'track', 'shipping', 'delivery', 'shipment', 'package', 'status', 'where'],
      status: 'PUBLISHED',
      authorId: 'admin-1',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'kb-3',
      title: 'Business hours',
      category: 'GENERAL',
      content: 'Demo support hours are Monday through Friday, 9:00 AM to 5:00 PM Eastern Time, excluding public holidays. This is fictional demonstration information.',
      keywords: ['hours', 'business', 'open', 'schedule', 'support hours', 'operating', 'days', 'time', 'when'],
      status: 'PUBLISHED',
      authorId: 'admin-1',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'kb-4',
      title: 'Refund requests',
      category: 'BILLING',
      content: 'Refund eligibility depends on the retailer’s policy and purchase details. QAssistly cannot access purchase or payment records. Please contact the retailer support team with your order number to request a refund review.',
      keywords: ['refund', 'return', 'money back', 'billing', 'reimbursement', 'cancel', 'payment', 'charge'],
      status: 'PUBLISHED',
      authorId: 'admin-1',
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'kb-5',
      title: 'Contact a person',
      category: 'GENERAL',
      content: 'Ask to speak with a human support agent at any time. The demo queue will show whether an available agent has accepted the conversation; it never reports an agent as connected before assignment.',
      keywords: ['human', 'agent', 'representative', 'person', 'contact', 'support agent', 'live', 'speak', 'talk', 'operator'],
      status: 'PUBLISHED',
      authorId: 'admin-1',
      createdAt: now,
      updatedAt: now
    }
  );
  }

  if (store.conversations.length === 0) {
    const earlier = new Date(Date.now() - 45 * 60 * 1000).toISOString();
  store.conversations.push(
    {
      id: 'conv-demo-resolved',
      customerId: 'customer-1',
      assignedAgentId: null,
      status: 'RESOLVED',
      title: 'Resetting an account password',
      category: 'account',
      channel: 'CHAT',
      priority: 'NORMAL',
      tags: ['account'],
      assignedAt: null,
      detectedIntent: 'PASSWORD_RESET',
      sentiment: 'POSITIVE',
      summary: null,
      escalationReason: null,
      createdAt: earlier,
      updatedAt: now,
      resolvedAt: now
    },
    {
      id: 'conv-demo-handoff',
      customerId: 'customer-1',
      assignedAgentId: null,
      status: 'WAITING_FOR_AGENT',
      title: 'Help with a delayed order',
      category: 'orders',
      channel: 'CHAT',
      priority: 'HIGH',
      tags: ['orders', 'handoff'],
      assignedAt: null,
      detectedIntent: 'ORDER_TRACKING',
      sentiment: 'NEUTRAL',
      summary: 'AI-generated demo summary: The customer requested help checking a delayed order. No order integration is connected. Suggested next step: verify the order using the retailer’s approved support process.',
      escalationReason: 'Customer requested human support',
      createdAt: earlier,
      updatedAt: now,
      resolvedAt: null
    }
  );
  store.messages.push(
    {
      id: 'message-demo-customer',
      conversationId: 'conv-demo-resolved',
      senderType: 'CUSTOMER',
      senderId: 'customer-1',
      content: 'How do I reset my password?',
      createdAt: earlier,
      messageType: 'TEXT'
    },
    {
      id: 'message-demo-ai',
      conversationId: 'conv-demo-resolved',
      senderType: 'AI',
      senderId: null,
      content: 'To reset your password, open the sign-in page and choose “Forgot password”. Enter the email address on your account and follow the secure reset link sent to your inbox.',
      createdAt: new Date(Date.parse(earlier) + 5000).toISOString(),
      messageType: 'TEXT'
    },
    {
      id: 'message-demo-escalation',
      conversationId: 'conv-demo-handoff',
      senderType: 'SYSTEM',
      senderId: null,
      content: 'Your request is in the human support queue. An agent has not yet accepted it.',
      createdAt: now,
      messageType: 'SYSTEM'
    }
  );
  store.feedback.push({
    id: 'feedback-demo',
    conversationId: 'conv-demo-resolved',
    customerId: 'customer-1',
    rating: 5,
    comment: 'The password reset steps were clear.',
    createdAt: now
  });
  }
}
