import { IntentType, type IntentTypeValue } from '@qassistly/shared';

export type IntentClassification = {
  intent: IntentTypeValue;
  confidence?: number;
  method: string;
  version: string;
};

const keywordMap: Record<IntentTypeValue, string[]> = {
  GREETING: ['hello', 'hi', 'hey', 'good morning', 'good afternoon', 'good evening', 'greetings', 'howdy', 'what is up', 'whats up'],
  ORDER_TRACKING: ['order', 'tracking', 'track', 'shipping', 'delivery', 'where is my order', 'package', 'shipment', 'delayed order'],
  REFUND: ['refund', 'money back', 'reimburse', 'reimbursement', 'returned', 'return item', 'charged incorrectly', 'chargeback'],
  CANCEL_ORDER: ['cancel', 'cancellation', 'stop order', 'terminate order', 'cancel order'],
  PASSWORD_RESET: ['password', 'reset', 'login', 'signin', 'sign in', 'cannot sign in', 'can not sign in', 'forgot password', 'change password', 'locked out'],
  PAYMENT_ISSUE: ['payment', 'charged', 'billing', 'card', 'invoice', 'credit card', 'debit', 'receipt'],
  ACCOUNT_ISSUE: ['account', 'profile', 'email', 'username', 'access', 'user profile'],
  GENERAL_QUERY: ['business hours', 'hours', 'open', 'schedule', 'operating hours', 'support hours', 'when are you open', 'help', 'question', 'support info', 'services'],
  HUMAN_SUPPORT: ['human', 'agent', 'speak to someone', 'representative', 'talk to support', 'talk to a person', 'real person', 'live agent', 'customer support', 'operator', 'connect me'],
  UNKNOWN: []
};

export function classifyIntent(message: string): IntentClassification {
  const normalized = message.toLowerCase().trim();
  const words = normalized.replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean);

  // Check greetings specifically if message is short or starts with a greeting
  const isPureGreeting = /^(hi|hello|hey|good morning|good afternoon|good evening|greetings|howdy)(!|\.|\?|\s|$)/i.test(normalized);

  const rankings = Object.entries(keywordMap)
    .filter(([intent]) => intent !== 'UNKNOWN')
    .map(([intent, keywords]) => {
      let score = 0;
      for (const phrase of keywords) {
        if (phrase.includes(' ')) {
          if (normalized.includes(phrase)) score += 2;
        } else {
          if (words.includes(phrase)) score += 1;
        }
      }
      if (intent === 'GREETING' && isPureGreeting) {
        score += 3;
      }
      return { intent: intent as IntentTypeValue, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (rankings.length === 0) {
    return { intent: IntentType.UNKNOWN, confidence: 0, method: 'keyword-rule', version: '1.1.0' };
  }

  const top = rankings[0];
  const confidence = Math.min(0.99, 0.6 + top.score * 0.12);
  return { intent: top.intent, confidence, method: 'keyword-rule', version: '1.1.0' };
}
