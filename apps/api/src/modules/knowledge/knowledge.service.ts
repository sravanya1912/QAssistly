import { randomUUID } from 'node:crypto';
import { inMemoryStore } from '../../storage.js';
import type { KnowledgeArticleRecord } from '../../types.js';

export function listKnowledgeArticles() {
  return inMemoryStore.knowledge.filter((article) => article.status === 'PUBLISHED');
}

const STOPWORDS = new Set([
  'the', 'and', 'or', 'to', 'in', 'on', 'at', 'by', 'for', 'of', 'with', 'about',
  'tell', 'me', 'my', 'you', 'your', 'how', 'what', 'who', 'whom', 'whose', 'which',
  'where', 'when', 'why', 'can', 'could', 'would', 'should', 'are', 'is', 'am', 'was',
  'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'i',
  'he', 'she', 'it', 'we', 'they', 'a', 'an', 'this', 'that', 'there', 'here', 'so',
  'if', 'not', 'no', 'yes', 'just', 'now', 'then', 'any', 'some', 'hi', 'hello', 'hey'
]);

export function searchKnowledgeArticles(query: string) {
  const search = query.toLowerCase().trim();
  if (!search) return listKnowledgeArticles();

  const allTerms = [...new Set(search.match(/[a-z0-9']+/g) ?? [])].filter((term) => term.length > 1);
  const informativeTerms = allTerms.filter((term) => !STOPWORDS.has(term));

  // If query contains no meaningful domain keywords (e.g. 'who am i', 'hi how are you'), do not match random articles
  if (informativeTerms.length === 0) {
    return [];
  }

  const terms = informativeTerms;

  return inMemoryStore.knowledge
    .filter((article) => article.status === 'PUBLISHED')
    .map((article) => {
      const title = article.title.toLowerCase();
      const titleWords = new Set(title.split(/[^a-z0-9]+/));
      const contentWords = new Set(article.content.toLowerCase().split(/[^a-z0-9]+/));
      const keywords = article.keywords.map((k) => k.toLowerCase());

      const score = terms.reduce((total, term) => {
        const keywordExact = keywords.some((k) => k === term || k.includes(term));
        const titleMatch = titleWords.has(term) || title.includes(term);
        const contentMatch = contentWords.has(term);
        return total + (keywordExact ? 5 : titleMatch ? 3 : contentMatch ? 1 : 0);
      }, 0);

      return { article, score };
    })
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score)
    .map(({ article }) => article);
}

export function createKnowledgeArticle(input: {
  title: string;
  category: string;
  content: string;
  keywords: string[];
  authorId?: string | null;
  status?: string;
}) {
  const newArticle: KnowledgeArticleRecord = {
    id: randomUUID(),
    title: input.title,
    category: input.category,
    content: input.content,
    keywords: input.keywords,
    status: (input.status as KnowledgeArticleRecord['status']) ?? 'DRAFT',
    authorId: input.authorId ?? null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  inMemoryStore.knowledge.push(newArticle);
  return newArticle;
}

export function updateKnowledgeArticle(
  id: string,
  input: {
    title?: string;
    category?: string;
    content?: string;
    keywords?: string[];
    status?: KnowledgeArticleRecord['status'];
  }
) {
  const article = inMemoryStore.knowledge.find((entry) => entry.id === id);
  if (!article) return null;
  if (input.title !== undefined) article.title = input.title;
  if (input.category !== undefined) article.category = input.category;
  if (input.content !== undefined) article.content = input.content;
  if (input.keywords !== undefined) article.keywords = input.keywords;
  if (input.status !== undefined) article.status = input.status;
  article.updatedAt = new Date().toISOString();
  return article;
}
