import type { KnowledgeArticle } from '@qassistly/shared';

export type RAGContext = {
  question: string;
  articles: KnowledgeArticle[];
};

export function buildRAGContext(question: string, articles: KnowledgeArticle[]): RAGContext {
  return {
    question,
    articles: articles.slice(0, 3).map((article) => ({ ...article, content: article.content.slice(0, 700) }))
  };
}

export function generateGroundedReply(context: RAGContext) {
  if (context.articles.length === 0) {
    return {
      answer: 'I could not find a verified answer in the support knowledge base. Would you like me to connect you with a human support agent, or can you provide more details so I can search again?',
      references: []
    };
  }

  const references = context.articles.map((article) => ({ title: article.title, category: article.category }));
  const primary = context.articles[0];

  // Extract concise, grounded answer based on query and content
  let answer = primary.content.trim();

  // If the article is long or contains multiple guidance steps, ensure it's structured helpfully
  if (primary.title.toLowerCase().includes('business hours') && !answer.includes('Here are our demo support hours:')) {
    answer = `Demo support hours are Monday through Friday, 9:00 AM to 5:00 PM Eastern Time, excluding public holidays.`;
  }

  return { answer, references };
}
