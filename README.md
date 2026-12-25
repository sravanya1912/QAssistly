# QAssistly

QAssistly is a full-stack customer-support demo with authenticated customer, agent, and administrator workspaces. It demonstrates grounded FAQ replies, a real-time agent handoff queue, browser speech input/output, and analytics calculated from the running dataset.

## Run locally

Requirements: Node.js 22 or newer and npm.

```powershell
npm install
Copy-Item .env.example .env
# Edit .env and replace JWT_SECRET with a random value of at least 32 characters.
npm run dev
```

Open the web client at <http://localhost:5173>. The API is at <http://localhost:4000>; its health check is `/api/health`, and the API overview is `/api/openapi.json`.

The API reads the root `.env` file in local development. The web client uses `VITE_API_URL` when provided, and otherwise connects to `http://localhost:4000`.

`docker-compose.yml` is a development convenience: it bind-mounts the source tree and runs `npm install` when containers start. It is not a production image or deployment configuration.

## Local demo accounts

The development server seeds these fictional accounts and a small sample dataset. The password for each seeded account is `DemoOnly123!`.

| Role | Email |
| --- | --- |
| Customer | `customer@qassistly.dev` |
| Support agent | `agent@qassistly.dev` |
| Administrator | `admin@qassistly.dev` |

Seed accounts are disabled when `NODE_ENV=production`. Never use the demo password or the local fallback JWT secret in a deployed environment. New customer accounts can be registered from the sign-up screen. Administrators can add agent accounts and publish/archive knowledge articles from the admin workspace.

To demonstrate handoff, sign in as the agent in one browser window and leave the Agent Workspace open (the agent must be marked available). In another window, sign in as the customer and request a human or ask an unsupported question. An assignment is only reported when an agent accepts it; otherwise the customer sees the waiting state.

## Key workflows

- **Customers:** register/sign in, start chat or browser-voice demo sessions, ask supported questions, view history and handoff status, request an agent, and rate a resolved conversation.
- **Agents:** see waiting and assigned conversations, accept one queue item at a time, read history and the generated handoff summary, reply live, transfer to another connected/available agent, toggle availability, and resolve.
- **Administrators:** see data-derived volume, intent, sentiment, response-time, resolution, escalation, rating, and agent metrics; filter/search conversations; create agents; and manage published knowledge articles.
- **AI demo mode:** deterministic intent/sentiment rules and the approved local FAQ dataset work without external credentials. Replies are based only on retrieved FAQ material. Requests without a sufficiently confident supported answer are escalated.
- **Voice demo:** uses browser speech recognition and speech synthesis when available. Voice transcripts are still stored as text messages. This is not a telephone/PSTN integration.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | API listen port |
| `JWT_SECRET` | local-only development value | JWT signing secret; must be at least 32 characters in production |
| `CLIENT_URL` | `http://localhost:5173` | Comma-separated allowed browser origins |
| `VITE_API_URL` | `http://localhost:4000` | Optional web-client API base URL |
| `NODE_ENV` | `development` | Production mode disables demo seeding and requires a secure JWT secret |
| `MONGODB_URI` | empty | Optional MongoDB connection string; when set, users, conversations, messages, knowledge articles, and feedback are loaded and persisted in MongoDB |
| `AI_CONFIDENCE_THRESHOLD` | `0.5` | Rule/retrieval confidence threshold from 0 to 1 |
| `AI_PROVIDER` | `local` | Use `openai-compatible` to enable the optional server-side chat-completions provider |
| `LLM_API_KEY` | empty | Provider credential; server only |
| `LLM_API_URL` | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` | OpenAI-compatible endpoint for a free/low-cost provider such as Gemini |
| `LLM_MODEL` | `gemini-2.0-flash` | Provider model name |

When `AI_PROVIDER=openai-compatible` and a key is configured, only messages with retrieved FAQ context are sent to that provider. Provider calls have a 12-second timeout; failures are logged without message content or secrets and fall back to local responses. Gemini and similar OpenAI-compatible free-tier providers are supported out of the box. Do not submit sensitive customer information to an external provider unless your organization has approved that data flow. Speech APIs run in the browser; no speech-provider API key is used.

### Free LLM options

The app works with any OpenAI-compatible API. These are good low-cost/free options for a local demo:

- Google Gemini (AI Studio)
- Groq
- OpenRouter

A typical Gemini setup is:

```env
AI_PROVIDER=openai-compatible
LLM_API_KEY=your_key_here
LLM_API_URL=https://generativelanguage.googleapis.com/v1beta/openai/chat/completions
LLM_MODEL=gemini-2.0-flash
```

## Quality checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
npm audit
```

The tests use the local deterministic response path and do not require paid AI credentials.

## Layout

```text
apps/
  api/src/
    modules/{admin,ai,auth,conversations,knowledge}/
    middleware/
    app.ts
    index.ts
  web/src/
    context/
    pages/
    services/
packages/shared/src/
```

## Persistence and deployment limitations

- Without `MONGODB_URI`, the app uses in-memory demo storage and records are lost when the API restarts. To enable MongoDB persistence, set `MONGODB_URI` to a reachable MongoDB database before starting the API. The API loads existing records and persists writes for users, conversations, messages, knowledge articles, and feedback; mutation responses wait for the MongoDB write and return `503` if it fails. Schema indexes cover record IDs, message/conversation lookup, article status, and one feedback record per conversation. The API fails to start if a configured MongoDB server cannot be reached rather than silently falling back.
- MongoDB persistence still serializes whole-store upserts rather than using transactional repository operations. It is not safe for multi-instance writes or as a substitute for backups, restore drills, retention policies, and migration tooling.
- Seed accounts are inserted only into an empty development store. In production, configure secure account provisioning; never expose demo credentials. Backups, restore drills, retention policies, and migration tooling are still required before production use.
- Queue assignment/availability is coordinated within one API process. Multi-instance deployments require a shared persistent store and Socket.IO adapter/coordination.
- Intent and sentiment analysis are transparent keyword heuristics, not a trained classifier. Confidence is rule/retrieval-derived; the language model is not trusted to grade its own confidence.
- The demo FAQ entries are fictional. There is no connection to real accounts, orders, payments, refunds, or telephony.
- Browser speech recognition and synthesis availability and accuracy depend on the browser and its privacy settings. A denied microphone permission leaves text chat usable.
- JWT logout removes the client token; stateless tokens are not individually revoked before expiry.

## API overview

All protected endpoints require a valid JWT in the Authorization header.

| Route | Access | Purpose |
| --- | --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout` | Public/authenticated | Customer auth and current profile |
| `GET/POST /api/conversations` | Customer | List or create own conversations |
| `GET /api/conversations/:id`, `GET/POST /api/conversations/:id/messages` | Conversation member | Read details/history or send a customer/agent message |
| `POST /api/conversations/:id/handoff` | Customer owner | Request an agent |
| `POST /api/conversations/:id/accept`, `POST /api/conversations/:id/transfer` | Agent | Accept or transfer a conversation |
| `PATCH /api/conversations/:id/status` | Assigned agent/admin | Resolve or close |
| `POST /api/conversations/:id/feedback` | Customer owner | Submit one post-resolution rating |
| `GET /api/agent/conversations`, `PATCH /api/agent/availability` | Agent | Queue and availability |
| `GET /api/admin/analytics`, `GET /api/admin/conversations`, `GET /api/admin/users` | Admin | Analytics, search, and account listing |
| `POST /api/admin/agents`, `/api/knowledge` | Admin | Create agent or knowledge article |
| `GET /api/knowledge/search?q=...` | Public | Search published demo knowledge |
