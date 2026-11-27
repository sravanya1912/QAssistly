import { SentimentType, type SentimentTypeValue } from '@qassistly/shared';

export type SentimentAnalysis = {
  sentiment: SentimentTypeValue | 'HIGHLY_FRUSTRATED';
  method: string;
  version: string;
};

export function analyzeSentiment(message: string): SentimentAnalysis {
  const normalized = message.toLowerCase();
  const negativeWords = ['angry', 'frustrated', 'terrible', 'hate', 'worst', 'urgent', 'broken', 'issue', 'confused', 'unacceptable', 'ridiculous', 'furious'];
  const positiveWords = ['thanks', 'great', 'happy', 'love', 'excellent', 'perfect'];
  const negativeCount = negativeWords.filter((word) => normalized.includes(word)).length;
  const positiveCount = positiveWords.filter((word) => normalized.includes(word)).length;

  if (negativeCount >= 2 || /(?:very|so|extremely)\s+(?:angry|frustrated)|\bfurious\b/i.test(message)) {
    return { sentiment: 'HIGHLY_FRUSTRATED', method: 'keyword-rule', version: '1.0.0' };
  }
  if (negativeCount > positiveCount && negativeCount > 0) {
    return { sentiment: SentimentType.NEGATIVE, method: 'keyword-rule', version: '1.0.0' };
  }
  if (positiveCount > negativeCount && positiveCount > 0) {
    return { sentiment: SentimentType.POSITIVE, method: 'keyword-rule', version: '1.0.0' };
  }

  return { sentiment: SentimentType.NEUTRAL, method: 'keyword-rule', version: '1.0.0' };
}
