import { searchKnowledgeArticles } from '../knowledge/knowledge.service.js';
import { buildRAGContext, generateGroundedReply } from './rag.service.js';
import { classifyIntent } from './intent.service.js';
import { analyzeSentiment } from './sentiment.service.js';
import { shouldEscalate } from './escalation.service.js';
import { generateProviderReply } from './llm.service.js';
import { extractConversationEntities, tryResolveMemoryQuestion } from './memory.service.js';

export async function processSupportRequest(
  message: string,
  category?: string,
  history?: Array<{ senderType: string; content: string }>
) {
  const intent = classifyIntent(message);
  const sentiment = analyzeSentiment(message);
  const escalation = shouldEscalate(message, category);

  // 1. Handle conversational greetings immediately
  if (intent.intent === 'GREETING') {
    const memory = extractConversationEntities([], message);
    const greetingText = memory.name
      ? `Hello ${memory.name}! Welcome to QAssistly customer support. How can I assist you today?`
      : 'Hello! Welcome to QAssistly customer support. How can I assist you today? You can ask me about our business hours, password resets, refund requests, or order tracking guidance.';

    return {
      intent,
      sentiment,
      articleCount: 0,
      confidence: 0.95,
      response: greetingText,
      references: [],
      category: category ?? 'general',
      shouldEscalate: false,
      escalationReason: null,
      provider: 'greeting-handler',
      usedFallback: false
    };
  }

  // 2. Search relevant knowledge articles with whole-word token matching
  let articles = searchKnowledgeArticles(message);
  if (articles.length === 0 && history && history.length > 0) {
    const recentQueries = history.slice(-2).map((h) => h.content).join(' ');
    const contextualArticles = searchKnowledgeArticles(recentQueries);
    if (contextualArticles.length > 0) {
      articles = contextualArticles;
    }
  }

  const hasRelevantArticles = articles.length > 0;
  const references = articles.map((article) => ({ title: article.title, category: article.category }));

  // 3. Attempt Gemini API Generation (when configured)
  let providerAnswer: string | null = null;
  try {
    providerAnswer = await generateProviderReply(message, articles, history);
  } catch {
    providerAnswer = null;
  }

  if (providerAnswer) {
    // Determine escalation based on customer explicit request or intent
    const shouldEscalateTurn = escalation.shouldEscalate || intent.intent === 'HUMAN_SUPPORT';
    return {
      intent,
      sentiment,
      articleCount: articles.length,
      confidence: hasRelevantArticles ? Math.max(intent.confidence ?? 0, 0.85) : 0.8,
      response: providerAnswer,
      references,
      category: category ?? 'general',
      shouldEscalate: shouldEscalateTurn,
      escalationReason: shouldEscalateTurn ? escalation.reason : null,
      provider: 'gemini',
      usedFallback: false
    };
  }

  // 4. Local Deterministic Fallback Mode
  // Check conversation memory questions first (e.g. "Who am I?", "How much did I pay?", "What is my order ID?")
  const memoryAnswer = tryResolveMemoryQuestion(message, history);
  if (memoryAnswer) {
    return {
      intent,
      sentiment,
      articleCount: 0,
      confidence: 0.95,
      response: memoryAnswer,
      references: [],
      category: category ?? 'general',
      shouldEscalate: false,
      escalationReason: null,
      provider: 'local-memory',
      usedFallback: true
    };
  }

  // If knowledge articles matched, use grounded knowledge reply
  if (hasRelevantArticles) {
    const context = buildRAGContext(message, articles.map((article) => ({
      id: article.id,
      title: article.title,
      category: article.category,
      content: article.content,
      keywords: article.keywords,
      status: article.status,
      authorId: article.authorId ?? null,
      createdAt: article.createdAt,
      updatedAt: article.updatedAt
    })));

    const grounded = generateGroundedReply(context);
    return {
      intent,
      sentiment,
      articleCount: articles.length,
      confidence: Math.max(intent.confidence ?? 0, 0.8),
      response: grounded.answer,
      references: grounded.references,
      category: category ?? 'general',
      shouldEscalate: escalation.shouldEscalate,
      escalationReason: escalation.reason,
      provider: 'local-knowledge-base',
      usedFallback: true
    };
  }

  // If no knowledge article matched and no memory question, honest fallback
  const fallbackMessage = 'I could not find a verified answer in the support knowledge base. Would you like me to connect you with a human support agent, or can you provide more details so I can search again?';

  return {
    intent,
    sentiment,
    articleCount: 0,
    confidence: 0,
    response: fallbackMessage,
    references: [],
    category: category ?? 'general',
    shouldEscalate: true,
    escalationReason: 'No verified answer in knowledge base',
    provider: 'local-fallback',
    usedFallback: true
  };
}
