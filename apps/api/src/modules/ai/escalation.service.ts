import { classifyIntent } from './intent.service.js';
import { analyzeSentiment } from './sentiment.service.js';

export function shouldEscalate(message: string, category?: string) {
  const intent = classifyIntent(message);
  const sentiment = analyzeSentiment(message);
  
  // Greetings must never trigger an escalation
  if (intent.intent === 'GREETING') {
    return {
      shouldEscalate: false,
      intent,
      sentiment,
      reason: null
    };
  }

  const humanRequested = /\b(human|agent|representative|real person|speak to someone|talk to (?:a )?person|talk to (?:an )?agent|connect me to (?:a )?person|connect me to (?:an )?agent|customer service rep|live agent|operator)\b/i.test(message);
  const unsupportedOrPrivate = /\b(private order|my private|individual order|account balance|card number|ssn)\b/i.test(message);
  const sensitiveCategory = category && ['security', 'dispute', 'payment'].some((value) => category.toLowerCase().includes(value));
  const repeatedFailure = /(?:again|still|already tried|did not work|doesn't work|not working|cannot resolve|none of this helps)/i.test(message);
  const highlyFrustrated = sentiment.sentiment === 'HIGHLY_FRUSTRATED';

  const should = humanRequested || unsupportedOrPrivate || highlyFrustrated || sensitiveCategory || intent.intent === 'HUMAN_SUPPORT' || repeatedFailure;

  return {
    shouldEscalate: should,
    intent,
    sentiment,
    reason: humanRequested || intent.intent === 'HUMAN_SUPPORT'
      ? 'Customer requested human support'
      : unsupportedOrPrivate
        ? 'Unsupported private lookup requires human review'
        : sensitiveCategory
          ? 'Sensitive issue requires human review'
          : highlyFrustrated
            ? 'Customer frustration detected'
            : repeatedFailure
              ? 'Repeated unsuccessful attempts'
              : null
  };
}
