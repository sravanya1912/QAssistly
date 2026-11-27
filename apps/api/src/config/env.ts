import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Candidate .env paths to ensure reliable loading across different working directories
const candidatePaths = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'qassistly/.env'),
  path.resolve(__dirname, '../../../.env'),
  path.resolve(__dirname, '../../../../.env'),
  path.resolve(__dirname, '../../.env')
];

for (const envPath of candidatePaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

export const env = {
  port: Number(process.env.PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET ?? (process.env.NODE_ENV === 'production' ? '' : 'local-demo-only-change-before-deploy-7fb27d9e'),
  clientUrl: process.env.CLIENT_URL ?? 'http://localhost:5173',
  nodeEnv: process.env.NODE_ENV ?? 'development',
  aiConfidenceThreshold: Number(process.env.AI_CONFIDENCE_THRESHOLD ?? 0.5),
  aiProvider: process.env.AI_PROVIDER ?? 'local',
  llmApiKey: process.env.LLM_API_KEY ?? '',
  llmApiUrl: process.env.LLM_API_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  llmModel: process.env.LLM_MODEL ?? 'gemini-3.1-flash-lite',
  mongoUri: process.env.MONGODB_URI ?? ''
};

if (env.nodeEnv === 'production' && env.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters in production');
}

if (!Number.isFinite(env.aiConfidenceThreshold) || env.aiConfidenceThreshold < 0 || env.aiConfidenceThreshold > 1) {
  throw new Error('AI_CONFIDENCE_THRESHOLD must be between 0 and 1');
}
