export type SavedReply = {
  id: string;
  title: string;
  content: string;
};

export type UserRecord = {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: 'CUSTOMER' | 'AGENT' | 'ADMIN';
  status?: 'ACTIVE' | 'SUSPENDED';
  available?: boolean;
  savedReplies?: SavedReply[];
  resetPasswordToken?: string | null;
  resetPasswordExpires?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ConversationRecord = {
  id: string;
  customerId: string;
  assignedAgentId?: string | null;
  status: 'AI_ACTIVE' | 'WAITING_FOR_AGENT' | 'AGENT_ACTIVE' | 'RESOLVED' | 'CLOSED';
  title: string;
  category: string;
  channel?: 'CHAT' | 'VOICE';
  priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  tags?: string[];
  assignedAt?: string | null;
  unreadCount?: number;
  detectedIntent?: string;
  sentiment?: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' | 'HIGHLY_FRUSTRATED' | 'UNKNOWN';
  summary?: string | null;
  escalationReason?: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
};

export type MessageRecord = {
  id: string;
  conversationId: string;
  senderType: 'CUSTOMER' | 'AI' | 'AGENT' | 'SYSTEM';
  senderId?: string | null;
  content: string;
  createdAt: string;
  messageType: 'TEXT' | 'SYSTEM' | 'ESCALATION' | 'INTERNAL';
};

export type KnowledgeArticleRecord = {
  id: string;
  title: string;
  category: string;
  content: string;
  keywords: string[];
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  authorId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FeedbackRecord = {
  id: string;
  conversationId: string;
  customerId: string;
  rating: number;
  comment?: string;
  createdAt: string;
};
