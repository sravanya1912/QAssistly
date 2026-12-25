import { randomUUID } from 'node:crypto';
import { inMemoryStore } from '../../storage.js';
import type { ConversationRecord, MessageRecord } from '../../types.js';

export function getConversationById(id: string) {
  return inMemoryStore.conversations.find((conversation) => conversation.id === id);
}

export function listCustomerConversations(customerId: string, searchQuery?: string) {
  let list = inMemoryStore.conversations.filter((conversation) => conversation.customerId === customerId);

  if (searchQuery && searchQuery.trim()) {
    const q = searchQuery.trim().toLowerCase();
    list = list.filter((conv) => {
      const matchTitle = conv.title.toLowerCase().includes(q);
      const matchCategory = conv.category.toLowerCase().includes(q);
      const matchMsg = inMemoryStore.messages.some(
        (m) => m.conversationId === conv.id && m.content.toLowerCase().includes(q)
      );
      return matchTitle || matchCategory || matchMsg;
    });
  }

  return list
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((conv) => {
      const convoMessages = inMemoryStore.messages.filter((m) => m.conversationId === conv.id);
      const lastMsg = convoMessages.length > 0 ? convoMessages[convoMessages.length - 1] : null;
      return {
        ...conv,
        lastMessage: lastMsg ? lastMsg.content.slice(0, 100) : null,
        unreadCount: 0
      };
    });
}

export function canAccessConversation(
  identity: { id: string; role: 'CUSTOMER' | 'AGENT' | 'ADMIN' },
  conversation: ConversationRecord
) {
  return identity.role === 'ADMIN' || conversation.customerId === identity.id || conversation.assignedAgentId === identity.id;
}

export function listAgentQueue(agentId: string) {
  return inMemoryStore.conversations
    .filter((conversation) => conversation.status === 'WAITING_FOR_AGENT' || conversation.assignedAgentId === agentId)
    .sort((a, b) => {
      const priorityRank: Record<string, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
      const rankDelta = (priorityRank[a.priority ?? 'NORMAL'] ?? 2) - (priorityRank[b.priority ?? 'NORMAL'] ?? 2);
      return rankDelta !== 0 ? rankDelta : a.createdAt.localeCompare(b.createdAt);
    })
    .map((conv) => {
      const customer = inMemoryStore.users.find((u) => u.id === conv.customerId);
      const convoMessages = inMemoryStore.messages.filter((m) => m.conversationId === conv.id);
      const lastMsg = convoMessages.length > 0 ? convoMessages[convoMessages.length - 1] : null;
      return {
        ...conv,
        customerName: customer?.name ?? 'Customer',
        customerEmail: customer?.email ?? '',
        lastMessage: lastMsg ? lastMsg.content.slice(0, 100) : null
      };
    });
}

export function assignConversation(conversationId: string, agentId: string) {
  const conversation = getConversationById(conversationId);
  if (!conversation || conversation.status !== 'WAITING_FOR_AGENT' || conversation.assignedAgentId) return null;
  const agent = inMemoryStore.users.find((user) => user.id === agentId && user.role === 'AGENT');
  if (!agent || agent.available === false || agent.status === 'SUSPENDED') return null;

  conversation.assignedAgentId = agentId;
  conversation.status = 'AGENT_ACTIVE';
  conversation.assignedAt = new Date().toISOString();
  conversation.updatedAt = conversation.assignedAt;
  return conversation;
}

export function transferConversation(conversationId: string, currentAgentId: string, nextAgentId: string) {
  const conversation = getConversationById(conversationId);
  const agent = inMemoryStore.users.find((user) => user.id === nextAgentId && user.role === 'AGENT' && user.available !== false);
  if (!conversation || conversation.status !== 'AGENT_ACTIVE' || conversation.assignedAgentId !== currentAgentId || nextAgentId === currentAgentId || !agent || !inMemoryStore.connectedAgentIds.has(agent.id)) return null;
  conversation.assignedAgentId = agent.id;
  conversation.updatedAt = new Date().toISOString();
  return conversation;
}

export function createConversation(input: {
  customerId: string;
  title: string;
  category: string;
  channel?: 'CHAT' | 'VOICE';
  status?: ConversationRecord['status'];
}) {
  const now = new Date().toISOString();
  const conversation: ConversationRecord = {
    id: randomUUID(),
    customerId: input.customerId,
    assignedAgentId: null,
    status: input.status ?? 'AI_ACTIVE',
    title: input.title,
    category: input.category,
    channel: input.channel ?? 'CHAT',
    detectedIntent: 'UNKNOWN',
    sentiment: 'NEUTRAL',
    priority: 'NORMAL',
    tags: [],
    assignedAt: null,
    summary: null,
    escalationReason: null,
    createdAt: now,
    updatedAt: now,
    resolvedAt: null
  };

  inMemoryStore.conversations.push(conversation);
  return conversation;
}

export function addMessage(input: {
  conversationId: string;
  senderType: MessageRecord['senderType'];
  senderId?: string | null;
  content: string;
  messageType?: MessageRecord['messageType'];
}) {
  const message: MessageRecord = {
    id: randomUUID(),
    conversationId: input.conversationId,
    senderType: input.senderType,
    senderId: input.senderId ?? null,
    content: input.content,
    createdAt: new Date().toISOString(),
    messageType: input.messageType ?? 'TEXT'
  };

  inMemoryStore.messages.push(message);

  const conversation = getConversationById(input.conversationId);
  if (conversation) {
    conversation.updatedAt = message.createdAt;
  }

  return message;
}

export function listConversationMessages(conversationId: string, limit = 100, offset = 0, options?: { includeInternal?: boolean }) {
  return inMemoryStore.messages
    .filter((message) => message.conversationId === conversationId)
    .filter((message) => options?.includeInternal || message.messageType !== 'INTERNAL')
    .sort((a, b) => {
      const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    })
    .slice(offset, offset + limit);
}

export function updateConversationMeta(conversationId: string, input: { priority?: ConversationRecord['priority']; tags?: string[] }) {
  const conversation = getConversationById(conversationId);
  if (!conversation) return null;
  if (input.priority) conversation.priority = input.priority;
  if (input.tags) conversation.tags = [...new Set(input.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))].slice(0, 12);
  conversation.updatedAt = new Date().toISOString();
  return conversation;
}

export function customerHistory(customerId: string, excludeConversationId?: string) {
  return inMemoryStore.conversations
    .filter((conversation) => conversation.customerId === customerId && conversation.id !== excludeConversationId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      status: conversation.status,
      updatedAt: conversation.updatedAt
    }));
}

export function updateConversationStatus(conversationId: string, status: ConversationRecord['status'], escalationReason?: string | null) {
  const conversation = getConversationById(conversationId);
  if (!conversation) return null;

  const validTransitions: Record<ConversationRecord['status'], ConversationRecord['status'][]> = {
    AI_ACTIVE: ['WAITING_FOR_AGENT', 'RESOLVED', 'CLOSED'],
    WAITING_FOR_AGENT: ['AGENT_ACTIVE', 'CLOSED'],
    AGENT_ACTIVE: ['RESOLVED', 'WAITING_FOR_AGENT', 'CLOSED'],
    RESOLVED: ['CLOSED', 'AGENT_ACTIVE', 'AI_ACTIVE', 'WAITING_FOR_AGENT'],
    CLOSED: []
  };

  const allowed = validTransitions[conversation.status] ?? [];
  if (!allowed.includes(status)) {
    throw new Error('Invalid conversation status transition');
  }

  conversation.status = status;
  conversation.escalationReason = escalationReason ?? conversation.escalationReason ?? null;
  if (status === 'RESOLVED') conversation.resolvedAt = new Date().toISOString();
  if (status === 'CLOSED') conversation.resolvedAt ??= new Date().toISOString();
  if (status === 'AGENT_ACTIVE' || status === 'AI_ACTIVE' || status === 'WAITING_FOR_AGENT') conversation.resolvedAt = null;
  conversation.updatedAt = new Date().toISOString();

  return conversation;
}

export function updateConversationTitle(conversationId: string, newTitle: string) {
  const conversation = getConversationById(conversationId);
  if (!conversation) return null;
  conversation.title = newTitle.trim().slice(0, 120);
  conversation.updatedAt = new Date().toISOString();
  return conversation;
}

export function escalateConversation(conversationId: string, reason: string, summary?: string) {
  const conversation = getConversationById(conversationId);
  if (!conversation || ['RESOLVED', 'CLOSED'].includes(conversation.status)) return null;
  if (conversation.status === 'AGENT_ACTIVE' && conversation.assignedAgentId) return conversation;

  conversation.status = 'WAITING_FOR_AGENT';
  conversation.escalationReason = reason;
  conversation.summary = summary ?? conversation.summary ?? null;
  if (conversation.sentiment === 'HIGHLY_FRUSTRATED' || conversation.sentiment === 'NEGATIVE') {
    conversation.priority = conversation.sentiment === 'HIGHLY_FRUSTRATED' ? 'URGENT' : 'HIGH';
  }
  conversation.updatedAt = new Date().toISOString();
  return conversation;
}
