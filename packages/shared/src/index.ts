export const Roles = {
  CUSTOMER: 'CUSTOMER',
  AGENT: 'AGENT',
  ADMIN: 'ADMIN'
} as const;

export type UserRole = (typeof Roles)[keyof typeof Roles];

export const ConversationStatus = {
  AI_ACTIVE: 'AI_ACTIVE',
  WAITING_FOR_AGENT: 'WAITING_FOR_AGENT',
  AGENT_ACTIVE: 'AGENT_ACTIVE',
  RESOLVED: 'RESOLVED',
  CLOSED: 'CLOSED'
} as const;

export type ConversationStatusType = (typeof ConversationStatus)[keyof typeof ConversationStatus];

export const IntentType = {
  GREETING: 'GREETING',
  ORDER_TRACKING: 'ORDER_TRACKING',
  REFUND: 'REFUND',
  CANCEL_ORDER: 'CANCEL_ORDER',
  PASSWORD_RESET: 'PASSWORD_RESET',
  PAYMENT_ISSUE: 'PAYMENT_ISSUE',
  ACCOUNT_ISSUE: 'ACCOUNT_ISSUE',
  GENERAL_QUERY: 'GENERAL_QUERY',
  HUMAN_SUPPORT: 'HUMAN_SUPPORT',
  UNKNOWN: 'UNKNOWN'
} as const;

export type IntentTypeValue = (typeof IntentType)[keyof typeof IntentType];

export const SentimentType = {
  POSITIVE: 'POSITIVE',
  NEUTRAL: 'NEUTRAL',
  NEGATIVE: 'NEGATIVE',
  UNKNOWN: 'UNKNOWN'
} as const;

export type SentimentTypeValue = (typeof SentimentType)[keyof typeof SentimentType];

export const UserStatus = {
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED'
} as const;

export type UserStatusType = (typeof UserStatus)[keyof typeof UserStatus];

export type UserSummary = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status?: UserStatusType;
};

export type AuthTokenPayload = {
  userId: string;
  email: string;
  role: UserRole;
  iat?: number;
  exp?: number;
};

export const ConversationPriority = {
  LOW: 'LOW',
  NORMAL: 'NORMAL',
  HIGH: 'HIGH',
  URGENT: 'URGENT'
} as const;

export type ConversationPriorityType = (typeof ConversationPriority)[keyof typeof ConversationPriority];

export type ConversationPayload = {
  id: string;
  customerId: string;
  assignedAgentId?: string | null;
  status: ConversationStatusType;
  title: string;
  category: string;
  priority?: ConversationPriorityType;
  tags?: string[];
  assignedAt?: string | null;
  lastMessage?: string | null;
  unreadCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type MessagePayload = {
  id: string;
  conversationId: string;
  senderType: 'CUSTOMER' | 'AI' | 'AGENT' | 'SYSTEM';
  senderId?: string | null;
  content: string;
  createdAt: string;
  messageType: 'TEXT' | 'SYSTEM' | 'ESCALATION' | 'INTERNAL';
};

export type KnowledgeArticle = {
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
