import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowLeft,
  Check,
  CircleUserRound,
  Inbox,
  MessageSquareText,
  Mic,
  NotebookPen,
  Search,
  Send,
  ShieldAlert,
  ToggleLeft,
  ToggleRight,
  User
} from 'lucide-react';
import { api, apiUrl, readToken, setCachedUser } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { ConnectionStatus, EmptyState, PageIntro, StatusBadge } from '../components/ui';

type Conversation = {
  id: string;
  title: string;
  category: string;
  status: string;
  assignedAgentId?: string | null;
  escalationReason?: string | null;
  summary?: string | null;
  customerId: string;
  updatedAt: string;
  detectedIntent?: string;
  sentiment?: string;
  priority?: string;
  tags?: string[];
  assignedAt?: string | null;
  channel?: string;
  lastMessage?: string | null;
  customerName?: string;
};

type Message = {
  id: string;
  conversationId: string;
  senderType: string;
  content: string;
  createdAt: string;
  messageType?: string;
  deliveryStatus?: 'sending' | 'sent' | 'failed';
};

type AvailableAgent = { id: string; name: string };
type SavedReply = { id: string; title: string; content: string };
type Customer = { id: string; name: string; email: string };
type HistoryItem = { id: string; title: string; status: string; updatedAt: string };

const filters = [
  { id: 'unassigned', label: 'Unassigned queue' },
  { id: 'active', label: 'My active' },
  { id: 'waiting', label: 'All waiting' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'all', label: 'All records' }
] as const;

export function AgentPage() {
  const { user } = useAuth();
  const [queue, setQueue] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [available, setAvailable] = useState(user?.available ?? true);
  const [customerTyping, setCustomerTyping] = useState(false);
  const [availableAgents, setAvailableAgents] = useState<AvailableAgent[]>([]);
  const [savedReplies, setSavedReplies] = useState<SavedReply[]>([]);
  const [transferTo, setTransferTo] = useState('');
  const [filter, setFilter] = useState<(typeof filters)[number]['id']>('unassigned');
  const [query, setQuery] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mobilePanel, setMobilePanel] = useState<'queue' | 'chat'>('queue');

  const bottomRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const selectedIdRef = useRef<string | undefined>(selected?.id);

  useEffect(() => {
    selectedIdRef.current = selected?.id;
  }, [selected?.id]);

  const refreshQueue = useCallback(async () => {
    const result = await api<{ conversations: Conversation[] }>('/api/agent/conversations');
    setQueue(result.conversations);
    setSelected((current) => (current ? result.conversations.find((item) => item.id === current.id) ?? current : null));
  }, []);

  const refreshMessages = useCallback(async (id: string) => {
    const result = await api<{ messages: Message[] }>(`/api/conversations/${id}/messages?limit=100`);
    setMessages(result.messages.map((m) => ({ ...m, deliveryStatus: 'sent' })));
  }, []);

  // 1. Initial Data Fetch
  useEffect(() => {
    void refreshQueue()
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not load the agent queue.'))
      .finally(() => setLoading(false));

    void api<{ user: { available?: boolean } }>('/api/auth/me')
      .then((result) => setAvailable(result.user.available ?? true))
      .catch(() => undefined);

    void api<{ replies: SavedReply[] }>('/api/agent/saved-replies')
      .then((result) => setSavedReplies(result.replies))
      .catch(() => undefined);
  }, [refreshQueue]);

  // 2. Persistent Single Socket Connection
  useEffect(() => {
    const token = readToken();
    if (!token) return;

    const socket = io(apiUrl(), {
      auth: { token },
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      if (selectedIdRef.current) {
        void refreshMessages(selectedIdRef.current);
      }
      void refreshQueue();
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('connect_error', () => {
      setConnected(false);
    });

    socket.on('conversation-created', () => void refreshQueue());
    socket.on('conversation-updated', () => void refreshQueue());

    socket.on('new-message', (message: Message) => {
      setMessages((current) => {
        if (current.some((item) => item.id === message.id)) {
          return current.map((item) => (item.id === message.id ? { ...message, deliveryStatus: 'sent' } : item));
        }
        if (message.senderType === 'AGENT') {
          const pendingIdx = current.findIndex(
            (item) =>
              item.deliveryStatus === 'sending' &&
              item.senderType === 'AGENT' &&
              item.content.trim() === message.content.trim()
          );
          if (pendingIdx !== -1) {
            const updated = [...current];
            updated[pendingIdx] = { ...message, deliveryStatus: 'sent' };
            return updated;
          }
        }
        return [...current, { ...message, deliveryStatus: 'sent' }];
      });
      void refreshQueue();
    });

    socket.on('internal-note', (message: Message) => {
      setMessages((current) => {
        if (current.some((item) => item.id === message.id)) return current;
        return [...current, { ...message, deliveryStatus: 'sent' }];
      });
    });

    socket.on('typing', (event: { role: string; isTyping: boolean }) => {
      if (event.role === 'CUSTOMER') {
        setCustomerTyping(event.isTyping);
      }
    });

    socket.on('agent-status', () => {
      void api<{ agents: AvailableAgent[] }>('/api/agent/available')
        .then((result) => setAvailableAgents(result.agents))
        .catch(() => setAvailableAgents([]));
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
  }, [refreshQueue, refreshMessages]);

  // 3. Room Management when Selected Conversation changes without reconnecting
  const selectedId = selected?.id;
  const assignedAgentId = selected?.assignedAgentId;
  const selectedStatus = selected?.status;

  useEffect(() => {
    if (assignedAgentId && selectedId) {
      socketRef.current?.emit('join-conversation', { conversationId: selectedId });

      void refreshMessages(selectedId).catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : 'Could not load this conversation.')
      );

      void api<{ conversation: Conversation; customer?: Customer; history?: HistoryItem[] }>(
        `/api/conversations/${selectedId}`
      )
        .then((result) => {
          setCustomer(result.customer ?? null);
          setHistory(result.history ?? []);
        })
        .catch(() => {
          setCustomer(null);
          setHistory([]);
        });
    } else {
      setMessages([]);
      setCustomer(null);
      setHistory([]);
    }

    if (selectedStatus === 'AGENT_ACTIVE' && assignedAgentId === user?.id) {
      void api<{ agents: AvailableAgent[] }>('/api/agent/available')
        .then((result) => setAvailableAgents(result.agents))
        .catch(() => setAvailableAgents([]));
    } else {
      setAvailableAgents([]);
    }
  }, [selectedId, assignedAgentId, selectedStatus, user?.id, refreshMessages]);

  // Auto-scroll messages
  useEffect(() => {
    if (typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, customerTyping]);

  const unassigned = queue.filter((item) => item.status === 'WAITING_FOR_AGENT' && !item.assignedAgentId);
  const waitingAll = queue.filter((item) => item.status === 'WAITING_FOR_AGENT');
  const mine = queue.filter((item) => item.assignedAgentId === user?.id);

  const visible = useMemo(() => {
    const base =
      filter === 'unassigned'
        ? unassigned
        : filter === 'active'
        ? mine.filter((item) => item.status === 'AGENT_ACTIVE')
        : filter === 'waiting'
        ? waitingAll
        : filter === 'resolved'
        ? mine.filter((item) => ['RESOLVED', 'CLOSED'].includes(item.status))
        : queue;

    const needle = query.trim().toLowerCase();
    return needle
      ? base.filter((item) =>
          `${item.title} ${item.escalationReason ?? ''} ${item.category}`.toLowerCase().includes(needle)
        )
      : base;
  }, [filter, mine, query, queue, unassigned, waitingAll]);

  async function accept(conversation: Conversation) {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ conversation: Conversation }>(`/api/conversations/${conversation.id}/accept`, {
        method: 'POST'
      });
      setSelected(result.conversation);
      setQueue((current) =>
        current.map((item) => (item.id === result.conversation.id ? result.conversation : item))
      );
      setMobilePanel('chat');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This request could not be accepted.');
      await refreshQueue();
    } finally {
      setBusy(false);
    }
  }

  async function toggleAvailability() {
    setBusy(true);
    setError('');
    try {
      const nextAvailable = !available;
      const result = await api<{ available: boolean }>('/api/agent/availability', {
        method: 'PATCH',
        body: JSON.stringify({ available: nextAvailable })
      });
      setAvailable(result.available);
      if (user) setCachedUser({ ...user, available: result.available });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update availability.');
    } finally {
      setBusy(false);
    }
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (!selected || !draft.trim() || busy) return;

    const content = draft.trim();
    setDraft('');
    if (selected) socketRef.current?.emit('typing', { conversationId: selected.id, isTyping: false });

    setBusy(true);
    setError('');

    // Optimistic message
    const tempId = `agent-opt-${Date.now()}`;
    const optimistic: Message = {
      id: tempId,
      conversationId: selected.id,
      senderType: 'AGENT',
      content,
      createdAt: new Date().toISOString(),
      messageType: 'TEXT',
      deliveryStatus: 'sending'
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const res = await api<{ message: Message; conversation: Conversation }>(
        `/api/conversations/${selected.id}/messages`,
        { method: 'POST', body: JSON.stringify({ content }) }
      );
      setMessages((prev) => {
        const alreadyHasServerMessage = prev.some((m) => m.id === res.message.id);
        if (alreadyHasServerMessage) {
          return prev.filter((m) => m.id !== tempId);
        }
        return prev.map((m) => (m.id === tempId ? { ...res.message, deliveryStatus: 'sent' } : m));
      });
      await refreshQueue();
    } catch (reason) {
      setDraft(content);
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, deliveryStatus: 'failed' } : m))
      );
      setError(reason instanceof Error ? reason.message : 'Reply could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  async function addNote() {
    if (!selected || !note.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ message: Message }>(`/api/conversations/${selected.id}/notes`, {
        method: 'POST',
        body: JSON.stringify({ content: note.trim() })
      });
      setNote('');
      setMessages((prev) => {
        if (prev.some((m) => m.id === res.message.id)) return prev;
        return [...prev, { ...res.message, deliveryStatus: 'sent' }];
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Internal note could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function onComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  function updateDraft(value: string) {
    setDraft(value);
    if (!selected) return;

    socketRef.current?.emit('typing', { conversationId: selected.id, isTyping: Boolean(value.trim()) });

    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      socketRef.current?.emit('typing', { conversationId: selected.id, isTyping: false });
    }, 2000);
  }

  async function resolve() {
    if (!selected) return;
    if (!window.confirm('Resolve this conversation? The customer will receive feedback prompt.')) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ conversation: Conversation }>(`/api/conversations/${selected.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'RESOLVED' })
      });
      setSelected(result.conversation);
      await refreshQueue();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not resolve this conversation.');
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ conversation: Conversation }>(`/api/conversations/${selected.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'AGENT_ACTIVE' })
      });
      setSelected(result.conversation);
      await refreshQueue();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not reopen this conversation.');
    } finally {
      setBusy(false);
    }
  }

  async function transfer() {
    if (!selected || !transferTo) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/conversations/${selected.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify({ agentId: transferTo })
      });
      setTransferTo('');
      setSelected(null);
      await refreshQueue();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not transfer this conversation.');
    } finally {
      setBusy(false);
    }
  }

  async function setPriority(priority: string) {
    if (!selected) return;
    const result = await api<{ conversation: Conversation }>(`/api/conversations/${selected.id}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ priority })
    });
    setSelected(result.conversation);
    await refreshQueue();
  }

  async function addTag() {
    if (!selected || !tagInput.trim()) return;
    const tags = [...(selected.tags ?? []), tagInput.trim()];
    const result = await api<{ conversation: Conversation }>(`/api/conversations/${selected.id}/meta`, {
      method: 'PATCH',
      body: JSON.stringify({ tags })
    });
    setSelected(result.conversation);
    setTagInput('');
    await refreshQueue();
  }

  const isAssigned = Boolean(selected?.assignedAgentId);

  return (
    <div className="space-y-6">
      <PageIntro
        kicker={
          <>
            <Inbox size={14} /> Agent workspace
          </>
        }
        title="Support inbox"
        description="Review customer requests, answer live handoffs via text or voice, and coordinate with private team notes."
        actions={
          <button
            disabled={busy}
            onClick={() => void toggleAvailability()}
            className="secondary-button !rounded-md"
          >
            {available ? <ToggleRight className="text-success" size={20} /> : <ToggleLeft size={20} />}
            <span>Status: {available ? 'Available' : 'Unavailable'}</span>
          </button>
        }
      />

      {error && <p role="alert" className="notice-error">{error}</p>}

      {/* Mobile Switcher */}
      <div className="flex gap-2 lg:hidden">
        <button
          className={mobilePanel === 'queue' ? 'primary-button !rounded-md' : 'secondary-button !rounded-md'}
          onClick={() => setMobilePanel('queue')}
        >
          Queue ({unassigned.length})
        </button>
        <button
          className={mobilePanel === 'chat' ? 'primary-button !rounded-md' : 'secondary-button !rounded-md'}
          onClick={() => setMobilePanel('chat')}
        >
          Active conversation
        </button>
      </div>

      <div className="grid min-h-[660px] overflow-hidden rounded-[10px] border border-line bg-surface lg:grid-cols-[210px_290px_1fr]">
        {/* Column 1: Queue Filters */}
        <aside
          className={`border-b border-line bg-surface-muted p-4 lg:border-b-0 lg:border-r ${
            mobilePanel === 'chat' ? 'hidden lg:block' : ''
          }`}
        >
          <h2 className="text-sm font-semibold text-ink">Views</h2>
          <div className="mt-3 space-y-1.5">
            {filters.map((item) => (
              <button
                key={item.id}
                onClick={() => setFilter(item.id)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-medium transition ${
                  filter === item.id ? 'bg-accent text-white shadow-xs' : 'text-ink hover:bg-surface'
                }`}
              >
                <span>{item.label}</span>
                <span className="text-[11px] opacity-80">
                  {item.id === 'unassigned'
                    ? unassigned.length
                    : item.id === 'active'
                    ? mine.filter((entry) => entry.status === 'AGENT_ACTIVE').length
                    : item.id === 'waiting'
                    ? waitingAll.length
                    : item.id === 'resolved'
                    ? mine.filter((entry) => ['RESOLVED', 'CLOSED'].includes(entry.status)).length
                    : queue.length}
                </span>
              </button>
            ))}
          </div>
          <div className="mt-6 rounded-md border border-line bg-surface p-3 text-xs leading-relaxed text-muted">
            <p className="font-semibold text-ink mb-1">Availability</p>
            {available
              ? 'You are marked available. Waiting queue items can be accepted immediately.'
              : 'You are offline/unavailable. Toggle status above to accept new customer requests.'}
          </div>
        </aside>

        {/* Column 2: Conversation List */}
        <aside
          className={`border-b border-line p-4 lg:border-b-0 lg:border-r ${
            mobilePanel === 'chat' ? 'hidden lg:block' : ''
          }`}
        >
          <label className="relative mb-3 block">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" size={14} />
            <input
              aria-label="Search conversations"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search title or customer"
              className="field-input !mt-0 !py-2 !pl-9 text-xs"
            />
          </label>

          {loading ? (
            <p className="px-1 py-6 text-sm text-muted">Loading queue...</p>
          ) : visible.length === 0 ? (
            <div className="rounded-md border border-dashed border-line p-6 text-center text-xs leading-5 text-muted">
              No conversations in this view.
            </div>
          ) : (
            <div className="space-y-2 overflow-y-auto max-h-[570px]">
              {visible.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    setSelected(item);
                    setMobilePanel('chat');
                  }}
                  className={`w-full rounded-md border p-3 text-left transition ${
                    selected?.id === item.id
                      ? 'border-accent bg-accent-soft shadow-xs'
                      : 'border-line bg-surface hover:bg-surface-muted'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="line-clamp-1 text-xs font-semibold text-ink">{item.title}</span>
                    {(item.priority === 'HIGH' || item.priority === 'URGENT') && (
                      <ShieldAlert size={14} className="shrink-0 text-warning" />
                    )}
                    {item.channel === 'VOICE' && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-accent font-semibold">
                        <Mic size={10} /> Voice
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={item.status} />
                    <span className="text-[10px] font-mono uppercase text-muted">
                      {item.priority ?? 'NORMAL'}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs text-muted">
                    {item.lastMessage ? `"${item.lastMessage}"` : (item.escalationReason ?? item.category)}
                  </p>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted">
                    <span>{item.customerName ?? 'Customer'}</span>
                    <span>{new Date(item.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </aside>

        {/* Column 3: Active Workspace */}
        <section
          className={`flex min-h-[610px] flex-col ${
            mobilePanel === 'queue' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {!selected ? (
            <EmptyState icon={<MessageSquareText size={24} />} title="Select a conversation">
              <p>Waiting queue items show escalation reasons. Click "Accept conversation" to take over and reply to the customer.</p>
            </EmptyState>
          ) : (
            <>
              {/* Header */}
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setMobilePanel('queue')}
                    className="rounded-md border border-line p-1.5 text-muted hover:bg-surface-muted lg:hidden"
                    aria-label="Back to queue"
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <div>
                    <h2 className="font-semibold text-ink flex items-center gap-2">
                      {selected.title}
                      {selected.channel === 'VOICE' && (
                        <span className="rounded bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent">
                          Voice Call
                        </span>
                      )}
                    </h2>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <ConnectionStatus online={connected} />
                      <span>Category: {selected.category}</span>
                      {selected.assignedAt && (
                        <span>Assigned {new Date(selected.assignedAt).toLocaleTimeString()}</span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {selected.status === 'WAITING_FOR_AGENT' && (
                    <button
                      disabled={busy || !available}
                      title={!available ? 'Set your status to Available to accept' : undefined}
                      onClick={() => void accept(selected)}
                      className="primary-button !px-3 !py-1.5 text-xs !rounded-md"
                    >
                      <Check size={15} />
                      {available ? 'Accept conversation' : 'Set Available to accept'}
                    </button>
                  )}

                  {isAssigned && selected.status === 'AGENT_ACTIVE' && (
                    <div className="flex flex-wrap items-center gap-2">
                      {availableAgents.length > 0 ? (
                        <>
                          <select
                            aria-label="Select agent to transfer to"
                            value={transferTo}
                            onChange={(event) => setTransferTo(event.target.value)}
                            className="field-input !mt-0 !w-36 !py-1.5 text-xs"
                          >
                            <option value="">Transfer to...</option>
                            {availableAgents.map((agent) => (
                              <option key={agent.id} value={agent.id}>
                                {agent.name}
                              </option>
                            ))}
                          </select>
                          <button
                            disabled={busy || !transferTo}
                            onClick={() => void transfer()}
                            className="secondary-button !px-3 !py-1.5 text-xs !rounded-md"
                          >
                            Transfer
                          </button>
                        </>
                      ) : null}

                      <button
                        disabled={busy}
                        onClick={() => void resolve()}
                        className="secondary-button !px-3 !py-1.5 text-xs !rounded-md"
                      >
                        <Check size={14} /> Resolve
                      </button>
                    </div>
                  )}

                  {isAssigned && selected.status === 'RESOLVED' && (
                    <button
                      disabled={busy}
                      onClick={() => void reopen()}
                      className="secondary-button !px-3 !py-1.5 text-xs !rounded-md"
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </header>

              {/* Workspace Main + Details Pane */}
              <div className="grid flex-1 overflow-hidden lg:grid-cols-[1fr_250px]">
                {/* Conversation Thread */}
                <div className="flex min-h-0 flex-col">
                  {selected.summary && (
                    <div className="border-b border-line bg-surface-muted px-5 py-2.5 text-xs leading-5 text-muted">
                      <strong className="text-ink">Handoff summary: </strong>
                      {selected.summary}
                    </div>
                  )}
                  {selected.escalationReason && (
                    <div className="flex items-center gap-2 border-b border-warning/20 bg-warning/8 px-5 py-2 text-xs text-warning">
                      <ShieldAlert size={14} /> {selected.escalationReason}
                    </div>
                  )}

                  <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
                    {!isAssigned ? (
                      <div className="mx-auto mt-12 max-w-sm rounded-md border border-line bg-surface-muted p-6 text-center">
                        <CircleUserRound className="mx-auto text-muted" size={28} />
                        <p className="mt-3 font-semibold text-ink">Accept to view customer thread</p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Customer message history and live chat are unlocked when you accept this item from the queue.
                        </p>
                        {selected.status === 'WAITING_FOR_AGENT' && (
                          <button
                            disabled={!available || busy}
                            onClick={() => void accept(selected)}
                            className="primary-button mt-4 !rounded-md w-full text-xs"
                          >
                            <Check size={15} />
                            {available ? 'Accept conversation' : 'Set Available to accept'}
                          </button>
                        )}
                      </div>
                    ) : (
                      messages.map((message) => {
                        const isAgent = message.senderType === 'AGENT' && message.messageType !== 'INTERNAL';
                        const isInternal = message.messageType === 'INTERNAL';
                        const isFailed = message.deliveryStatus === 'failed';
                        const isPending = message.deliveryStatus === 'sending';

                        return (
                          <article
                            key={message.id}
                            className={`flex ${isAgent || isInternal ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[85%] rounded-md px-4 py-3 text-sm ${
                                isInternal
                                  ? 'border border-dashed border-warning/50 bg-warning/10 text-ink'
                                  : isAgent
                                  ? isFailed
                                    ? 'border border-danger/40 bg-danger/10 text-ink'
                                    : 'bg-accent text-white'
                                  : message.senderType === 'SYSTEM'
                                  ? 'border border-line bg-surface-muted text-ink'
                                  : 'border border-line bg-surface text-ink'
                              }`}
                            >
                              <div
                                className={`mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider ${
                                  isAgent ? (isFailed ? 'text-danger' : 'text-white/80') : 'text-muted'
                                }`}
                              >
                                {isInternal
                                  ? '🔒 Private Internal Note'
                                  : message.senderType === 'CUSTOMER'
                                  ? 'Customer'
                                  : message.senderType === 'AI'
                                  ? 'AI Assistant'
                                  : message.senderType === 'AGENT'
                                  ? 'You'
                                  : 'System'}
                                <span className="font-normal normal-case tracking-normal">
                                  {new Date(message.createdAt).toLocaleTimeString([], {
                                    hour: 'numeric',
                                    minute: '2-digit'
                                  })}
                                </span>
                              </div>
                              <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>
                              {isPending && <span className="text-[10px] opacity-80 block mt-1">Sending...</span>}
                              {isFailed && <span className="text-[10px] text-danger block mt-1">Failed to send reply</span>}
                            </div>
                          </article>
                        );
                      })
                    )}
                    {customerTyping && (
                      <p className="text-xs text-muted italic">Customer is currently typing...</p>
                    )}
                    <div ref={bottomRef} />
                  </div>

                  {/* Message Reply Form */}
                  {isAssigned && selected.status === 'AGENT_ACTIVE' && (
                    <form onSubmit={(event) => void send(event)} className="border-t border-line p-4">
                      {savedReplies.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          <span className="text-[10px] text-muted self-center mr-1">Quick replies:</span>
                          {savedReplies.map((reply) => (
                            <button
                              type="button"
                              key={reply.id}
                              onClick={() => updateDraft(reply.content)}
                              className="rounded-md border border-line px-2 py-1 text-[11px] text-muted hover:bg-surface-muted hover:text-ink transition"
                            >
                              {reply.title}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex items-end gap-2 rounded-md border border-line p-2 focus-within:border-accent">
                        <textarea
                          aria-label="Write a reply"
                          value={draft}
                          onChange={(event) => updateDraft(event.target.value)}
                          onKeyDown={onComposerKey}
                          rows={2}
                          maxLength={4000}
                          placeholder="Reply to the customer... (Enter to send, Shift+Enter for new line)"
                          className="max-h-32 min-h-12 flex-1 resize-y bg-transparent px-3 py-2 text-sm text-ink outline-none placeholder:text-muted"
                        />
                        <button
                          aria-label="Send reply"
                          disabled={!draft.trim() || busy}
                          type="submit"
                          className="primary-button !mb-1 !px-3.5 !py-3 !rounded-md"
                        >
                          <Send size={16} />
                        </button>
                      </div>
                    </form>
                  )}
                  {selected.status === 'RESOLVED' && (
                    <p className="border-t border-line px-5 py-3 text-xs font-medium text-success">
                      This conversation has been resolved. Click "Reopen" above if the customer needs further assistance.
                    </p>
                  )}
                </div>

                {/* Right Context Sidebar: Customer details & Internal Notes */}
                <aside className="hidden border-l border-line bg-surface-muted p-4 text-xs lg:block overflow-y-auto">
                  <h3 className="font-semibold text-ink text-sm">Customer Details</h3>
                  {customer ? (
                    <div className="mt-2 space-y-1 text-muted">
                      <p className="font-medium text-ink flex items-center gap-1.5">
                        <User size={13} /> {customer.name}
                      </p>
                      <p className="text-muted">{customer.email}</p>
                    </div>
                  ) : (
                    <p className="mt-2 text-muted italic">Customer info visible upon accepting.</p>
                  )}

                  <div className="mt-4 border-t border-line pt-3 space-y-1.5">
                    <p className="text-muted">
                      <strong>Intent:</strong>{' '}
                      <span className="font-mono text-ink">
                        {(selected.detectedIntent ?? 'UNKNOWN').replaceAll('_', ' ')}
                      </span>
                    </p>
                    <p className="text-muted">
                      <strong>Sentiment:</strong>{' '}
                      <span className="font-mono text-ink">{selected.sentiment ?? 'NEUTRAL'}</span>
                    </p>
                    <p className="text-muted">
                      <strong>Channel:</strong>{' '}
                      <span className="font-mono text-ink">{selected.channel ?? 'CHAT'}</span>
                    </p>
                  </div>

                  {isAssigned && selected.status === 'AGENT_ACTIVE' && (
                    <>
                      <label className="mt-4 block font-medium text-ink">
                        Priority Level
                        <select
                          aria-label="Conversation priority"
                          value={selected.priority ?? 'NORMAL'}
                          onChange={(event) => void setPriority(event.target.value)}
                          className="field-input !py-1.5 text-xs"
                        >
                          {['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((value) => (
                            <option key={value}>{value}</option>
                          ))}
                        </select>
                      </label>

                      <div className="mt-3 flex flex-wrap gap-1">
                        {(selected.tags ?? []).map((tag) => (
                          <span key={tag} className="rounded-md border border-line bg-surface px-2 py-0.5 text-[10px] text-muted">
                            #{tag}
                          </span>
                        ))}
                      </div>
                      <div className="mt-2 flex gap-1.5">
                        <input
                          aria-label="Add tag"
                          value={tagInput}
                          onChange={(event) => setTagInput(event.target.value)}
                          className="field-input !mt-0 !py-1 text-xs"
                          placeholder="Tag label"
                        />
                        <button
                          type="button"
                          onClick={() => void addTag()}
                          className="secondary-button !px-2.5 !py-1 text-xs !rounded-md"
                        >
                          Add
                        </button>
                      </div>

                      {/* Internal Notes Section */}
                      <label className="mt-5 block font-medium text-ink">
                        <NotebookPen size={13} className="mr-1 inline" />
                        Private Internal Note
                        <textarea
                          aria-label="Internal note"
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                          rows={3}
                          className="field-input text-xs"
                          placeholder="Notes are private to staff and never visible to the customer."
                        />
                      </label>
                      <button
                        disabled={!note.trim() || busy}
                        onClick={() => void addNote()}
                        className="secondary-button mt-2 w-full !py-1.5 text-xs !rounded-md"
                      >
                        Save internal note
                      </button>
                    </>
                  )}

                  {history.length > 0 && (
                    <div className="mt-6 border-t border-line pt-4">
                      <h4 className="font-semibold text-ink">Prior tickets ({history.length})</h4>
                      <ul className="mt-2 space-y-2 text-muted">
                        {history.map((item) => (
                          <li key={item.id} className="rounded border border-line bg-surface p-2">
                            <p className="font-medium text-ink line-clamp-1">{item.title}</p>
                            <p className="text-[10px] text-muted mt-0.5">
                              {item.status.replaceAll('_', ' ').toLowerCase()}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </aside>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
