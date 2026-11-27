import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  BookOpen,
  Headset,
  Search,
  ShieldCheck,
  Users,
  UserRoundPlus,
  X,
  PhoneCall,
  Star,
  ExternalLink
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../services/api';

type Metrics = {
  totalConversations: number;
  aiResolved: number;
  escalated: number;
  resolutionRate: number;
  escalationRate: number;
  averageFirstResponseMs: number;
  averageResolutionMs: number;
  averageRating: number | null;
  feedbackCount: number;
};

type Analytics = {
  metrics: Metrics;
  volumeByDay: Array<{ date: string; count: number }>;
  intentDistribution: Array<{ intent: string; count: number }>;
  sentimentDistribution: Array<{ sentiment: string; count: number }>;
  agentPerformance: Array<{
    id: string;
    name: string;
    available: boolean;
    online: boolean;
    assigned: number;
    resolved: number;
  }>;
};

type User = { id: string; name: string; email: string; role: string; status?: string; available: boolean; online: boolean };
type Article = { id: string; title: string; category: string; content: string; status: string; keywords: string[] };
type Conversation = {
  id: string;
  title: string;
  category: string;
  status: string;
  detectedIntent?: string;
  channel?: string;
  escalationReason?: string | null;
  summary?: string | null;
  updatedAt: string;
  createdAt?: string;
  customer?: { id: string; name: string; email: string } | null;
};
type Message = { id: string; conversationId: string; senderType: string; content: string; createdAt: string; messageType?: string };

const emptyMetrics: Metrics = {
  totalConversations: 0,
  aiResolved: 0,
  escalated: 0,
  resolutionRate: 0,
  escalationRate: 0,
  averageFirstResponseMs: 0,
  averageResolutionMs: 0,
  averageRating: null,
  feedbackCount: 0
};

function formatDuration(milliseconds: number) {
  if (!milliseconds) return '—';
  const mins = Math.round(milliseconds / 60000);
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function BarList({ items, color = 'bg-accent' }: { items: Array<{ label: string; count: number }>; color?: string }) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return items.length ? (
    <div className="space-y-4">
      {items.map((item) => (
        <div key={item.label}>
          <div className="mb-1.5 flex justify-between gap-3 text-xs">
            <span className="truncate text-muted">{item.label.replaceAll('_', ' ')}</span>
            <span className="font-mono text-muted">{item.count}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
            <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(4, (item.count / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  ) : (
    <p className="text-sm text-muted">No data recorded yet.</p>
  );
}

export function AdminPage() {
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [agentForm, setAgentForm] = useState({ name: '', email: '', password: '' });
  const [articleForm, setArticleForm] = useState({ title: '', category: 'GENERAL', content: '', keywords: '' });
  const [notice, setNotice] = useState('');

  // Conversation Detail Modal
  const [inspectingConv, setInspectingConv] = useState<Conversation | null>(null);
  const [inspectMessages, setInspectMessages] = useState<Message[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectFeedback, setInspectFeedback] = useState<{ rating: number; comment?: string } | null>(null);

  const loadAnalytics = useCallback(async () => {
    const params = new URLSearchParams();
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    const [stats, accountData, knowledgeData] = await Promise.all([
      api<Analytics>(`/api/admin/analytics?${params}`),
      api<{ users: User[] }>('/api/admin/users'),
      api<{ articles: Article[] }>('/api/admin/knowledge')
    ]);
    setAnalytics(stats);
    setUsers(accountData.users);
    setArticles(knowledgeData.articles);
  }, [fromDate, toDate]);

  const loadConversations = useCallback(
    async (targetPage = page) => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      params.set('page', String(targetPage));
      params.set('limit', '25');
      const result = await api<{
        conversations: Conversation[];
        pagination: { page: number; total: number; pages: number };
      }>(`/api/admin/conversations?${params}`);
      setConversations(result.conversations);
      if (result.pagination) {
        setTotalPages(Math.max(1, result.pagination.pages));
        setTotalCount(result.pagination.total);
      }
    },
    [fromDate, page, search, statusFilter, toDate]
  );

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, fromDate, toDate]);

  useEffect(() => {
    void Promise.all([loadAnalytics(), loadConversations()])
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Admin data could not be loaded.'))
      .finally(() => setLoading(false));
  }, [loadAnalytics, loadConversations]);

  async function openConversationDetails(conv: Conversation) {
    setInspectingConv(conv);
    setInspectLoading(true);
    setInspectMessages([]);
    setInspectFeedback(null);
    try {
      const [msgRes, detailRes] = await Promise.all([
        api<{ messages: Message[] }>(`/api/conversations/${conv.id}/messages?limit=100`),
        api<{ conversation: Conversation; feedback?: { rating: number; comment?: string } }>(
          `/api/conversations/${conv.id}`
        )
      ]);
      setInspectMessages(msgRes.messages);
      if (detailRes.feedback) {
        setInspectFeedback(detailRes.feedback);
      }
    } catch {
      // ignore
    } finally {
      setInspectLoading(false);
    }
  }

  async function createAgent(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await api('/api/admin/agents', { method: 'POST', body: JSON.stringify(agentForm) });
      setAgentForm({ name: '', email: '', password: '' });
      setNotice('Agent account created successfully. The agent can now sign in.');
      await loadAnalytics();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Agent account could not be created.');
    }
  }

  async function createArticle(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await api('/api/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          title: articleForm.title,
          category: articleForm.category,
          content: articleForm.content,
          keywords: articleForm.keywords.split(',').map((keyword) => keyword.trim()).filter(Boolean),
          status: 'PUBLISHED'
        })
      });
      setArticleForm({ title: '', category: 'GENERAL', content: '', keywords: '' });
      setNotice('Knowledge article published and immediately available to the AI assistant.');
      const knowledgeData = await api<{ articles: Article[] }>('/api/admin/knowledge');
      setArticles(knowledgeData.articles);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Knowledge article could not be saved.');
    }
  }

  async function toggleArticle(article: Article) {
    const status = article.status === 'PUBLISHED' ? 'ARCHIVED' : 'PUBLISHED';
    setError('');
    setNotice('');
    try {
      await api(`/api/knowledge/${article.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      const result = await api<{ articles: Article[] }>('/api/admin/knowledge');
      setArticles(result.articles);
      setNotice(`${article.title} is now ${status.toLowerCase()}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Article status could not be changed.');
    }
  }

  async function toggleUserStatus(userId: string, currentStatus?: string) {
    const nextStatus = currentStatus === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setError('');
    setNotice('');
    try {
      await api(`/api/admin/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus })
      });
      await loadAnalytics();
      setNotice(`User account status updated to ${nextStatus.toLowerCase()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update user status');
    }
  }

  const metrics = analytics?.metrics ?? emptyMetrics;

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="eyebrow">
            <ShieldCheck size={15} /> ADMIN OPERATIONS CONTROL
          </span>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">Operations overview</h1>
          <p className="mt-1 text-sm text-muted">
            Computed live from customer conversations, agent queues, knowledge queries, and feedback ratings.
          </p>
        </div>
        <button
          onClick={() => {
            setLoading(true);
            void Promise.all([loadAnalytics(), loadConversations()])
              .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Refresh failed.'))
              .finally(() => setLoading(false));
          }}
          className="secondary-button !rounded-md"
        >
          <Activity size={16} /> Refresh metrics
        </button>
      </div>

      {/* Date Range Filter */}
      <section aria-label="Analytics date range" className="surface-card flex flex-wrap items-end gap-3 p-4">
        <label className="field-label text-xs">
          From (UTC)
          <input
            type="date"
            value={fromDate}
            max={toDate || undefined}
            onChange={(event) => setFromDate(event.target.value)}
            className="field-input !mt-1 !py-1.5"
          />
        </label>
        <label className="field-label text-xs">
          To (UTC)
          <input
            type="date"
            value={toDate}
            min={fromDate || undefined}
            onChange={(event) => setToDate(event.target.value)}
            className="field-input !mt-1 !py-1.5"
          />
        </label>
        <button
          type="button"
          className="secondary-button !py-1.5 text-xs"
          onClick={() => {
            setFromDate('');
            setToDate('');
          }}
        >
          Clear range
        </button>
        <p className="text-xs text-muted self-center ml-auto">Inclusive UTC dates</p>
      </section>

      {error && <p role="alert" className="notice-error">{error}</p>}
      {notice && <p role="status" className="notice-success">{notice}</p>}

      {loading ? (
        <p className="surface-card p-8 text-sm text-muted">Loading analytics...</p>
      ) : (
        <>
          {/* Key Metric Tiles */}
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ['Total conversations', `${metrics.totalConversations}`, 'All recorded support requests'],
              ['Resolved by AI', `${metrics.aiResolved}`, `${(metrics.resolutionRate * 100).toFixed(0)}% overall resolution rate`],
              ['Human escalations', `${metrics.escalated}`, `${(metrics.escalationRate * 100).toFixed(0)}% escalated to agents`],
              ['Customer satisfaction', metrics.averageRating === null ? '—' : `${metrics.averageRating.toFixed(1)} / 5`, `${metrics.feedbackCount} submitted ratings`]
            ].map(([title, value, caption]) => (
              <article key={title} className="surface-card p-5">
                <p className="text-xs font-medium text-muted">{title}</p>
                <p className="mt-3 text-3xl font-semibold tracking-tight text-ink">{value}</p>
                <p className="mt-2 text-xs text-muted">{caption}</p>
              </article>
            ))}
          </section>

          {/* Volume Chart & Response Times */}
          <section className="grid gap-4 lg:grid-cols-3">
            <article className="surface-card p-6 lg:col-span-2">
              <div className="mb-6 flex items-center justify-between">
                <div>
                  <h2 className="font-semibold text-ink">Conversation volume by day</h2>
                  <p className="mt-1 text-xs text-muted">Counted by customer creation timestamp</p>
                </div>
                <Activity className="text-accent" size={18} />
              </div>
              {!analytics?.volumeByDay.length ? (
                <p className="py-8 text-sm text-muted">Volume history will appear as conversations are created.</p>
              ) : (
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart data={analytics.volumeByDay.slice(-14)} margin={{ top: 5, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="#E7E2DF" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={(date: string) => date.slice(5)} tick={{ fill: '#78716C', fontSize: 10 }} axisLine={{ stroke: '#E7E2DF' }} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: '#78716C', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #E7E2DF', borderRadius: 8 }} labelStyle={{ color: '#292524' }} itemStyle={{ color: '#854D5A' }} />
                    <Bar dataKey="count" name="Conversations" fill="#854D5A" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </article>

            <article className="surface-card p-6">
              <div className="mb-6 flex items-center justify-between">
                <div>
                  <h2 className="font-semibold text-ink">Response times</h2>
                  <p className="mt-1 text-xs text-muted">Computed operational averages</p>
                </div>
                <Activity className="text-accent" size={18} />
              </div>
              <div className="space-y-5">
                <div>
                  <p className="text-xs text-muted">First response time</p>
                  <p className="mt-1 text-2xl font-semibold text-ink">{formatDuration(metrics.averageFirstResponseMs)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted">Time to full resolution</p>
                  <p className="mt-1 text-2xl font-semibold text-ink">{formatDuration(metrics.averageResolutionMs)}</p>
                </div>
              </div>
            </article>
          </section>

          {/* Top Intents, Sentiment, and Agent Workload */}
          <section className="grid gap-4 lg:grid-cols-3">
            <article className="surface-card p-6">
              <h2 className="mb-5 font-semibold text-ink">Top customer intents</h2>
              <BarList
                items={(analytics?.intentDistribution ?? [])
                  .sort((a, b) => b.count - a.count)
                  .slice(0, 6)
                  .map((item) => ({ label: item.intent, count: item.count }))}
              />
            </article>
            <article className="surface-card p-6">
              <h2 className="mb-5 font-semibold text-ink">Sentiment breakdown</h2>
              <BarList
                color="bg-accent"
                items={(analytics?.sentimentDistribution ?? []).map((item) => ({ label: item.sentiment, count: item.count }))}
              />
            </article>
            <article className="surface-card p-6">
              <div className="mb-5 flex items-center gap-2">
                <Headset className="text-accent" size={17} />
                <h2 className="font-semibold text-ink">Agent workload</h2>
              </div>
              {analytics?.agentPerformance.length ? (
                <div className="space-y-4">
                  {analytics.agentPerformance.map((agent) => (
                    <div key={agent.id} className="flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{agent.name}</p>
                        <p className="mt-0.5 text-muted">
                          {agent.resolved} resolved · {agent.assigned} assigned
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          agent.online
                            ? 'bg-success/15 text-success'
                            : agent.available
                            ? 'bg-surface-muted text-muted'
                            : 'bg-danger/15 text-danger'
                        }`}
                      >
                        {agent.online ? 'Online' : agent.available ? 'Offline' : 'Unavailable'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">No agent accounts found.</p>
              )}
            </article>
          </section>

          {/* Telephony Gateway & PSTN Phone Line Card */}
          <section className="surface-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-success/15 text-success">
                  <PhoneCall size={20} />
                </span>
                <div>
                  <h2 className="font-semibold text-ink">Telephony Gateway (PSTN Phone Calling)</h2>
                  <p className="text-xs text-muted">Inbound call routing & IVR webhook configuration</p>
                </div>
              </div>
              <span className="rounded-full bg-success/15 px-3 py-1 text-xs font-semibold text-success">
                Active Webhook Endpoint
              </span>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-3 text-xs">
              <div className="rounded-md border border-line bg-surface-muted p-4">
                <p className="font-semibold text-ink uppercase tracking-wider text-[10px] text-muted">Support Hotline</p>
                <p className="mt-1 font-mono text-base font-bold text-ink">+1 (800) 555-QAST</p>
                <p className="mt-1 text-muted">Toll-free demo number with interactive voice menu</p>
              </div>
              <div className="rounded-md border border-line bg-surface-muted p-4 md:col-span-2">
                <p className="font-semibold text-ink uppercase tracking-wider text-[10px] text-muted">Twilio / SIP Webhook URL</p>
                <code className="mt-1 block font-mono text-xs font-semibold text-accent bg-surface p-2 rounded border border-line">
                  POST /api/voice/telephony-webhook
                </code>
                <p className="mt-1.5 text-muted">
                  Parses DTMF & spoken input. Option 1 invokes the grounded AI speech assistant; Option 2 enqueues the caller into the live agent queue.
                </p>
              </div>
            </div>
          </section>

          {/* Interactive Conversation Explorer */}
          <section className="surface-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-5">
              <div>
                <h2 className="font-semibold text-ink">Conversation explorer</h2>
                <p className="mt-1 text-xs text-muted">
                  Click any conversation row to inspect the full transcript, notes, and handoff history ({totalCount} total).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <label className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={15} />
                  <input
                    aria-label="Search conversations"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Customer or topic"
                    className="field-input !w-52 !py-1.5 !pl-9 text-xs"
                  />
                </label>
                <select
                  aria-label="Filter conversation status"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                  className="field-input !w-44 !py-1.5 text-xs"
                >
                  <option value="">All statuses</option>
                  {['AI_ACTIVE', 'WAITING_FOR_AGENT', 'AGENT_ACTIVE', 'RESOLVED', 'CLOSED'].map((status) => (
                    <option key={status}>{status}</option>
                  ))}
                </select>
              </div>
            </div>

            {conversations.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted">No conversations match this filter.</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[750px] text-left text-sm">
                    <thead className="bg-surface-muted text-[10px] uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-5 py-3 font-medium">Conversation</th>
                        <th className="px-5 py-3 font-medium">Customer</th>
                        <th className="px-5 py-3 font-medium">Channel</th>
                        <th className="px-5 py-3 font-medium">Intent</th>
                        <th className="px-5 py-3 font-medium">Status</th>
                        <th className="px-5 py-3 font-medium">Updated</th>
                        <th className="px-5 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {conversations.map((item) => (
                        <tr
                          key={item.id}
                          onClick={() => void openConversationDetails(item)}
                          className="hover:bg-accent-soft/40 cursor-pointer transition"
                        >
                          <td className="px-5 py-4">
                            <p className="font-semibold text-ink">{item.title}</p>
                            <p className="mt-0.5 text-xs text-muted">{item.escalationReason ?? item.category}</p>
                          </td>
                          <td className="px-5 py-4">
                            <p className="text-ink font-medium text-xs">{item.customer?.name ?? 'Customer'}</p>
                            <p className="text-[11px] text-muted">{item.customer?.email ?? '—'}</p>
                          </td>
                          <td className="px-5 py-4 text-xs">
                            <span className="font-mono uppercase text-muted">{item.channel ?? 'CHAT'}</span>
                          </td>
                          <td className="px-5 py-4 text-xs text-muted">
                            {(item.detectedIntent ?? 'UNKNOWN').replaceAll('_', ' ')}
                          </td>
                          <td className="px-5 py-4">
                            <span className="rounded-full bg-surface-muted px-2.5 py-1 text-[10px] font-semibold text-muted">
                              {item.status.replaceAll('_', ' ')}
                            </span>
                          </td>
                          <td className="px-5 py-4 text-xs text-muted">
                            {new Date(item.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                          </td>
                          <td className="px-5 py-4 text-right">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void openConversationDetails(item);
                              }}
                              className="text-xs text-accent hover:underline inline-flex items-center gap-1 font-semibold"
                            >
                              View transcript <ExternalLink size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-muted">
                    <span>
                      Page {page} of {totalPages} ({totalCount} conversations)
                    </span>
                    <div className="flex gap-2">
                      <button
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="secondary-button !px-3 !py-1 text-xs"
                      >
                        Previous
                      </button>
                      <button
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="secondary-button !px-3 !py-1 text-xs"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Creation Cards: Agent Accounts & Knowledge Articles */}
          <section className="grid gap-4 lg:grid-cols-2">
            {/* Create Agent Account */}
            <article className="surface-card p-6">
              <div className="mb-5 flex items-center gap-2">
                <UserRoundPlus className="text-accent" size={18} />
                <h2 className="font-semibold text-ink">Create an agent account</h2>
              </div>
              <form onSubmit={(event) => void createAgent(event)} className="grid gap-3 sm:grid-cols-2">
                <input
                  aria-label="Agent name"
                  required
                  minLength={2}
                  maxLength={100}
                  value={agentForm.name}
                  onChange={(event) => setAgentForm({ ...agentForm, name: event.target.value })}
                  placeholder="Full name"
                  className="field-input"
                />
                <input
                  aria-label="Agent email"
                  required
                  type="email"
                  value={agentForm.email}
                  onChange={(event) => setAgentForm({ ...agentForm, email: event.target.value })}
                  placeholder="Email address"
                  className="field-input"
                />
                <input
                  aria-label="Temporary password"
                  required
                  type="password"
                  minLength={10}
                  maxLength={128}
                  value={agentForm.password}
                  onChange={(event) => setAgentForm({ ...agentForm, password: event.target.value })}
                  placeholder="Temporary password (10+ chars)"
                  className="field-input sm:col-span-2"
                />
                <button className="primary-button sm:col-span-2 !rounded-md">
                  <UserRoundPlus size={15} /> Create agent
                </button>
              </form>

              <div className="mt-5 border-t border-line pt-4">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
                  <Users size={13} className="mr-1 inline" /> Registered Staff & Users
                </p>
                <div className="max-h-36 space-y-2 overflow-y-auto">
                  {users.map((user) => (
                    <div key={user.id} className="flex items-center justify-between gap-3 text-xs">
                      <span className="truncate text-ink font-medium">
                        {user.name} <span className="text-muted font-normal">· {user.role.toLowerCase()}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-muted font-mono">{user.email}</span>
                        {user.role !== 'ADMIN' && (
                          <button
                            type="button"
                            onClick={() => void toggleUserStatus(user.id, user.status)}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium border transition ${
                              user.status === 'SUSPENDED'
                                ? 'bg-error/10 text-error border-error/20 hover:bg-error/20'
                                : 'bg-success/10 text-success border-success/20 hover:bg-success/20'
                            }`}
                          >
                            {user.status === 'SUSPENDED' ? 'Suspended' : 'Active'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </article>

            {/* Knowledge Base Management */}
            <article className="surface-card p-6">
              <div className="mb-5 flex items-center gap-2">
                <BookOpen className="text-accent" size={18} />
                <h2 className="font-semibold text-ink">Knowledge base articles</h2>
                <span className="ml-auto text-xs text-muted">
                  {articles.filter((article) => article.status === 'PUBLISHED').length} published
                </span>
              </div>
              <form onSubmit={(event) => void createArticle(event)} className="space-y-3">
                <input
                  aria-label="Article question"
                  required
                  minLength={2}
                  maxLength={160}
                  value={articleForm.title}
                  onChange={(event) => setArticleForm({ ...articleForm, title: event.target.value })}
                  placeholder="Article title or user question"
                  className="field-input"
                />
                <input
                  aria-label="Article category"
                  required
                  minLength={2}
                  value={articleForm.category}
                  onChange={(event) => setArticleForm({ ...articleForm, category: event.target.value })}
                  placeholder="Category (e.g. BILLING, ACCOUNT, ORDERS)"
                  className="field-input"
                />
                <textarea
                  aria-label="Article answer"
                  required
                  minLength={10}
                  maxLength={4000}
                  rows={3}
                  value={articleForm.content}
                  onChange={(event) => setArticleForm({ ...articleForm, content: event.target.value })}
                  placeholder="Verified ground truth answer..."
                  className="field-input resize-y"
                />
                <input
                  aria-label="Article search keywords"
                  value={articleForm.keywords}
                  onChange={(event) => setArticleForm({ ...articleForm, keywords: event.target.value })}
                  placeholder="Search keywords separated by commas"
                  className="field-input"
                />
                <button className="primary-button !rounded-md">
                  <BookOpen size={15} /> Publish article
                </button>
              </form>

              <div className="mt-6 space-y-2 border-t border-line pt-4 max-h-48 overflow-y-auto">
                {articles.map((article) => (
                  <div key={article.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">{article.title}</p>
                      <p className="mt-0.5 text-[10px] text-muted">
                        {article.category} · {article.status.toLowerCase()}
                      </p>
                    </div>
                    <button
                      onClick={() => void toggleArticle(article)}
                      className="shrink-0 rounded-md border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold text-ink transition hover:border-accent hover:bg-accent-soft hover:text-accent"
                    >
                      {article.status === 'PUBLISHED' ? 'Archive' : 'Publish'}
                    </button>
                  </div>
                ))}
              </div>
            </article>
          </section>
        </>
      )}

      {/* Interactive Conversation Transcript Modal */}
      {inspectingConv && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="flex h-[600px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <header className="flex items-center justify-between border-b border-line bg-surface-muted px-6 py-4">
              <div>
                <h3 className="font-semibold text-ink text-base">{inspectingConv.title}</h3>
                <p className="text-xs text-muted mt-0.5">
                  ID: {inspectingConv.id} · Channel: {inspectingConv.channel ?? 'CHAT'} · Status: {inspectingConv.status}
                </p>
              </div>
              <button
                onClick={() => setInspectingConv(null)}
                className="rounded-full p-1.5 text-muted hover:bg-surface hover:text-ink transition"
              >
                <X size={18} />
              </button>
            </header>

            {/* Context Info */}
            <div className="border-b border-line bg-canvas/60 px-6 py-3 text-xs space-y-1">
              <p>
                <strong>Customer:</strong> {inspectingConv.customer?.name ?? 'Customer'} ({inspectingConv.customer?.email ?? 'N/A'})
              </p>
              {inspectingConv.escalationReason && (
                <p className="text-warning">
                  <strong>Escalation reason:</strong> {inspectingConv.escalationReason}
                </p>
              )}
              {inspectFeedback && (
                <p className="text-success flex items-center gap-1">
                  <Star size={13} fill="currentColor" />
                  <strong>Customer Rating:</strong> {inspectFeedback.rating} / 5 stars
                  {inspectFeedback.comment && <span>· "{inspectFeedback.comment}"</span>}
                </p>
              )}
            </div>

            {/* Messages Transcript */}
            <div className="flex-1 space-y-3 overflow-y-auto p-6 text-sm">
              {inspectLoading ? (
                <p className="text-muted text-center py-8">Loading message history...</p>
              ) : inspectMessages.length === 0 ? (
                <p className="text-muted text-center py-8">No messages recorded for this conversation.</p>
              ) : (
                inspectMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-lg p-3 text-xs leading-relaxed ${
                      msg.messageType === 'INTERNAL'
                        ? 'border border-dashed border-warning/40 bg-warning/10 text-ink'
                        : msg.senderType === 'CUSTOMER'
                        ? 'bg-accent/15 text-ink'
                        : msg.senderType === 'AI'
                        ? 'bg-surface-muted text-ink'
                        : msg.senderType === 'AGENT'
                        ? 'border border-accent/30 bg-accent-soft text-ink'
                        : 'border border-line bg-surface-muted text-muted text-center'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between font-semibold uppercase tracking-wider text-[10px] text-muted">
                      <span>
                        {msg.messageType === 'INTERNAL'
                          ? '🔒 Private Internal Note'
                          : msg.senderType}
                      </span>
                      <span>{new Date(msg.createdAt).toLocaleTimeString()}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  </div>
                ))
              )}
            </div>

            <footer className="border-t border-line bg-surface-muted px-6 py-3 flex justify-end">
              <button
                onClick={() => setInspectingConv(null)}
                className="secondary-button !rounded-md text-xs !py-1.5"
              >
                Close transcript
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
