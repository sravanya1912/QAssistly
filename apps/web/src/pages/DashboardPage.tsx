import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  AlertCircle,
  ArrowLeft,
  Edit2,
  Headphones,
  MessageCircle,
  Mic,
  Plus,
  RotateCw,
  Send,
  Sparkles,
  Star,
  UserCheck,
  Volume2
} from 'lucide-react';
import { api, apiUrl, readToken } from '../services/api';
import { ConnectionStatus, EmptyState, PageIntro, StatusBadge } from '../components/ui';
import { VoiceCallModal } from '../components/VoiceCallModal';

type Conversation = {
  id: string;
  title: string;
  category: string;
  status: string;
  assignedAgentId?: string | null;
  escalationReason?: string | null;
  summary?: string | null;
  updatedAt: string;
  channel?: string;
  lastMessage?: string | null;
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

const suggestions = [
  'What are your business hours?',
  'How do I reset my password?',
  'Can I request a refund?',
  'I would like to talk to a person'
];

function draftKey(id: string) {
  return `qassistly-draft-${id}`;
}

let tempCounter = 0;
function nextTempId() {
  tempCounter += 1;
  return `opt-${tempCounter}`;
}

export function DashboardPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [socketOnline, setSocketOnline] = useState(false);
  const [feedback, setFeedback] = useState(0);
  const [comment, setComment] = useState('');
  const [feedbackDone, setFeedbackDone] = useState(false);
  const [otherTyping, setOtherTyping] = useState(false);
  const [voiceCallOpen, setVoiceCallOpen] = useState(false);
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const scrollRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const selectedIdRef = useRef<string | undefined>(selected?.id);

  useEffect(() => {
    selectedIdRef.current = selected?.id;
  }, [selected?.id]);

  const loadConversations = useCallback(async () => {
    const result = await api<{ conversations: Conversation[] }>('/api/conversations');
    setConversations(result.conversations);
    setSelected((current) => (current ? result.conversations.find((item) => item.id === current.id) ?? current : null));
    return result.conversations;
  }, []);

  const loadMessages = useCallback(async (id: string) => {
    const result = await api<{ messages: Message[] }>(`/api/conversations/${id}/messages?limit=100`);
    setMessages(
      result.messages
        .filter((message) => message.messageType !== 'INTERNAL')
        .map((m) => ({ ...m, deliveryStatus: 'sent' }))
    );
  }, []);

  // 1. Initial Conversation Fetch
  useEffect(() => {
    void loadConversations()
      .then((items) => {
        if (items[0]) {
          setSelected(items[0]);
          setMobileView('chat');
        }
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load conversations.'))
      .finally(() => setLoading(false));
  }, [loadConversations]);

  // 2. Persistent Single Socket Connection per User Session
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
      setSocketOnline(true);
      if (selectedIdRef.current) {
        void loadMessages(selectedIdRef.current);
      }
      void loadConversations();
    });

    socket.on('disconnect', () => {
      setSocketOnline(false);
    });

    socket.on('connect_error', () => {
      setSocketOnline(false);
    });

    socket.on('new-message', (message: Message) => {
      if (message.messageType === 'INTERNAL') return;
      setMessages((current) => {
        if (current.some((item) => item.id === message.id)) {
          return current.map((item) => (item.id === message.id ? { ...message, deliveryStatus: 'sent' } : item));
        }
        if (message.senderType === 'CUSTOMER') {
          const pendingIdx = current.findIndex(
            (item) =>
              item.deliveryStatus === 'sending' &&
              item.senderType === 'CUSTOMER' &&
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
      void loadConversations();
    });

    socket.on('typing', (event: { role: string; isTyping: boolean }) => {
      if (event.role === 'AGENT') {
        setOtherTyping(event.isTyping);
      }
    });

    socket.on('conversation-updated', (event: { conversation?: Conversation }) => {
      if (event.conversation) {
        const updated = event.conversation;
        setSelected((curr) => (curr?.id === updated.id ? updated : curr));
        setConversations((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setSocketOnline(false);
    };
  }, [loadConversations, loadMessages]);

  // 3. Join Conversation Room when selectedId changes without disconnecting socket
  const selectedId = selected?.id;
  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      setDraft('');
      return;
    }

    setFeedback(0);
    setComment('');
    setFeedbackDone(false);
    setDraft(localStorage.getItem(draftKey(selectedId)) ?? '');

    // Join room
    socketRef.current?.emit('join-conversation', { conversationId: selectedId });

    void loadMessages(selectedId).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : 'Unable to load messages.')
    );

    void api<{ conversation: Conversation; feedback?: { rating: number; comment?: string } }>(
      `/api/conversations/${selectedId}`
    )
      .then((result) => {
        if (result.feedback) {
          setFeedback(result.feedback.rating);
          setComment(result.feedback.comment ?? '');
          setFeedbackDone(true);
        }
      })
      .catch(() => undefined);
  }, [selectedId, loadMessages]);

  // Save Draft to LocalStorage
  useEffect(() => {
    if (selectedId) localStorage.setItem(draftKey(selectedId), draft);
  }, [draft, selectedId]);

  // Auto-scroll messages
  useEffect(() => {
    if (typeof scrollRef.current?.scrollTo === 'function') {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages.length, otherTyping]);

  // Create Conversation
  async function createConversation(channel: 'CHAT' | 'VOICE' = 'CHAT') {
    setError('');
    try {
      const result = await api<{ conversation: Conversation }>('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({
          title: channel === 'VOICE' ? 'Voice AI customer call' : 'Customer support question',
          category: 'general',
          channel
        })
      });
      setConversations((current) => [result.conversation, ...current]);
      setSelected(result.conversation);
      setMessages([]);
      setMobileView('chat');

      if (channel === 'VOICE') {
        setVoiceCallOpen(true);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not start a conversation.');
    }
  }

  // Send Message with Optimistic UI & Retry
  async function sendMessage(event?: FormEvent, preset?: string, retryMessage?: Message) {
    event?.preventDefault();
    const content = (retryMessage?.content ?? preset ?? draft).trim();
    if (!content || !selected || sending) return;

    setSending(true);
    setError('');

    if (!retryMessage) {
      setDraft('');
      if (selectedId) localStorage.removeItem(draftKey(selectedId));
    }

    // Debounce stop typing
    if (selected) {
      socketRef.current?.emit('typing', { conversationId: selected.id, isTyping: false });
    }

    // Create optimistic local message
    const tempId = retryMessage?.id ?? nextTempId();
    const optimisticMessage: Message = {
      id: tempId,
      conversationId: selected.id,
      senderType: 'CUSTOMER',
      content,
      createdAt: new Date().toISOString(),
      messageType: 'TEXT',
      deliveryStatus: 'sending'
    };

    if (!retryMessage) {
      setMessages((prev) => [...prev, optimisticMessage]);
    } else {
      setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, deliveryStatus: 'sending' } : m)));
    }

    try {
      const res = await api<{ message: Message; conversation: Conversation }>(
        `/api/conversations/${selected.id}/messages`,
        { method: 'POST', body: JSON.stringify({ content }) }
      );

      // Reconcile optimistic message with server message without duplication
      setMessages((prev) => {
        const alreadyHasServerMessage = prev.some((m) => m.id === res.message.id);
        if (alreadyHasServerMessage) {
          return prev.filter((m) => m.id !== tempId);
        }
        return prev.map((m) => (m.id === tempId ? { ...res.message, deliveryStatus: 'sent' } : m));
      });
      setSelected(res.conversation);
      void loadConversations();
    } catch (reason) {
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, deliveryStatus: 'failed' } : m))
      );
      setError(reason instanceof Error ? reason.message : 'Message was not sent. Click retry to resend.');
    } finally {
      setSending(false);
    }
  }

  function onComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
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

  async function requestHuman() {
    if (!selected) return;
    setError('');
    try {
      const result = await api<{ conversation: Conversation }>(`/api/conversations/${selected.id}/handoff`, {
        method: 'POST'
      });
      setSelected(result.conversation);
      setConversations((current) => current.map((item) => (item.id === selected.id ? result.conversation : item)));
      await loadMessages(selected.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to request an agent.');
    }
  }

  function speak(content: string) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(content);
    utterance.rate = 1.05;
    window.speechSynthesis.speak(utterance);
  }

  async function submitFeedback() {
    if (!selected || feedback < 1) return;
    try {
      await api(`/api/conversations/${selected.id}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ rating: feedback, comment: comment.trim() || undefined })
      });
      setFeedbackDone(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save feedback.');
    }
  }

  async function handleSaveTitle() {
    if (!selected || !titleDraft.trim()) {
      setIsEditingTitle(false);
      return;
    }
    try {
      const res = await api<{ conversation: Conversation }>(`/api/conversations/${selected.id}/title`, {
        method: 'PATCH',
        body: JSON.stringify({ title: titleDraft.trim() })
      });
      setSelected(res.conversation);
      await loadConversations();
      setIsEditingTitle(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update title');
    }
  }

  async function reopenConversation() {
    if (!selected) return;
    setSending(true);
    try {
      const res = await api<{ conversation: Conversation }>(`/api/conversations/${selected.id}/reopen`, {
        method: 'POST'
      });
      setSelected(res.conversation);
      await loadConversations();
      await loadMessages(selected.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reopen conversation');
    } finally {
      setSending(false);
    }
  }

  const displayedConversations = conversations.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return c.title.toLowerCase().includes(q) || c.category.toLowerCase().includes(q);
  });

  const terminal = selected && ['RESOLVED', 'CLOSED'].includes(selected.status);

  return (
    <div className="space-y-6">
      <PageIntro
        kicker="Customer workspace"
        title="Support conversations"
        description="Communicate with our grounded AI assistant via text or voice, or request an available human agent anytime."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void createConversation('VOICE')}
              className="secondary-button !rounded-md"
              title="Open full AI Voice Calling interface"
            >
              <Mic size={16} className="text-accent" />
              Start Voice Call
            </button>
            <button
              onClick={() => void createConversation('CHAT')}
              className="primary-button !rounded-md"
            >
              <Plus size={16} />
              New chat
            </button>
          </div>
        }
      />

      {error && <p role="alert" className="notice-error">{error}</p>}

      {/* Main Container */}
      <div className="grid min-h-[660px] overflow-hidden rounded-[10px] border border-line bg-surface lg:grid-cols-[290px_1fr]">
        {/* Left Sidebar: Conversations List */}
        <aside
          className={`border-b border-line bg-surface-muted p-4 lg:border-b-0 lg:border-r ${
            mobileView === 'chat' && selected ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="mb-4 flex items-center justify-between px-1">
            <h2 className="text-sm font-semibold text-ink">Conversations</h2>
            <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-muted">
              {conversations.length}
            </span>
          </div>

          <div className="mb-3">
            <input
              type="text"
              placeholder="Search conversations..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="field-input !py-1.5 text-xs w-full"
            />
          </div>

          {loading ? (
            <p className="px-2 py-8 text-sm text-muted">Loading conversations...</p>
          ) : displayedConversations.length === 0 ? (
            <div className="rounded-md border border-dashed border-line bg-surface p-5 text-center">
              <MessageCircle className="mx-auto text-muted" size={24} />
              <p className="mt-3 text-sm font-medium text-ink">No conversations found</p>
              <p className="mt-1 text-xs text-muted">Start a chat or voice call to get help.</p>
              <button
                onClick={() => void createConversation('CHAT')}
                className="primary-button mt-4 w-full text-xs"
              >
                Start your first chat
              </button>
            </div>
          ) : (
            <div className="space-y-2 overflow-y-auto max-h-[580px]">
              {displayedConversations.map((conversation) => (
                <button
                  key={conversation.id}
                  onClick={() => {
                    setSelected(conversation);
                    setMobileView('chat');
                  }}
                  className={`w-full rounded-md border p-3 text-left transition ${
                    selected?.id === conversation.id
                      ? 'border-accent bg-accent-soft shadow-xs'
                      : 'border-transparent bg-surface hover:border-line'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-1 text-sm font-medium text-ink">{conversation.title}</span>
                    {conversation.channel === 'VOICE' && (
                      <span className="inline-flex items-center gap-1 rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                        <Mic size={10} /> Voice
                      </span>
                    )}
                  </div>
                  {conversation.lastMessage && (
                    <p className="mt-1 line-clamp-1 text-xs text-muted italic">"{conversation.lastMessage}"</p>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <StatusBadge status={conversation.status} />
                  </div>
                  <p className="mt-2 text-[11px] text-muted">
                    {new Date(conversation.updatedAt).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </p>
                </button>
              ))}
            </div>
          )}
        </aside>

        {/* Right Section: Active Conversation Pane */}
        <section
          className={`flex min-h-[610px] flex-col ${
            mobileView === 'list' && !selected ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {!selected ? (
            <EmptyState icon={<Headphones size={24} />} title="How can we assist you?">
              <p>Select an ongoing conversation or click "New chat" to ask about business hours, password resets, or order help.</p>
            </EmptyState>
          ) : (
            <>
              {/* Header */}
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setMobileView('list')}
                    className="rounded-md border border-line p-1.5 text-muted hover:bg-surface-muted hover:text-ink lg:hidden"
                    aria-label="Back to conversations list"
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <div className="min-w-0">
                    {isEditingTitle ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleSaveTitle();
                            if (e.key === 'Escape') setIsEditingTitle(false);
                          }}
                          className="field-input !py-1 text-xs"
                          autoFocus
                        />
                        <button onClick={() => void handleSaveTitle()} className="primary-button !py-1 !px-2 text-xs">Save</button>
                        <button onClick={() => setIsEditingTitle(false)} className="secondary-button !py-1 !px-2 text-xs">Cancel</button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 group">
                        <h2 className="truncate font-semibold text-ink">{selected.title}</h2>
                        <button
                          onClick={() => { setTitleDraft(selected.title); setIsEditingTitle(true); }}
                          className="opacity-0 group-hover:opacity-100 transition p-1 hover:text-ink text-muted"
                          title="Rename conversation"
                        >
                          <Edit2 size={12} />
                        </button>
                      </div>
                    )}
                    <p className="mt-0.5 text-xs text-muted">
                      {selected.channel === 'VOICE' ? 'Voice session · ' : 'Chat · '}
                      {selected.status.replaceAll('_', ' ').toLowerCase()}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <ConnectionStatus online={socketOnline} />

                  {/* Launch Voice Call for this Conversation */}
                  <button
                    onClick={() => setVoiceCallOpen(true)}
                    className="secondary-button !px-3 !py-1.5 text-xs !rounded-md"
                    title="Launch voice call mode"
                  >
                    <Mic size={14} className="text-accent" />
                    <span className="hidden sm:inline">Voice Call</span>
                  </button>

                  {terminal ? (
                    <button
                      onClick={() => void reopenConversation()}
                      className="secondary-button !px-3 !py-1.5 text-xs !rounded-md text-accent hover:text-accent-hover"
                      title="Reopen conversation"
                    >
                      <RotateCw size={14} />
                      Reopen
                    </button>
                  ) : selected.status !== 'WAITING_FOR_AGENT' &&
                    selected.status !== 'AGENT_ACTIVE' ? (
                      <button
                        onClick={() => void requestHuman()}
                        className="secondary-button !px-3 !py-1.5 text-xs !rounded-md"
                      >
                        <UserCheck size={14} />
                        Talk to a person
                      </button>
                    ) : null}
                </div>
              </header>

              {/* Status Notices */}
              {selected.status === 'WAITING_FOR_AGENT' && (
                <div className="flex items-center gap-2 border-b border-warning/20 bg-warning/8 px-5 py-2.5 text-xs text-warning">
                  <span className="h-2 w-2 rounded-full bg-warning animate-ping" />
                  Your request is in the human support queue. An agent will connect shortly.
                </div>
              )}
              {selected.status === 'AGENT_ACTIVE' && (
                <div className="flex items-center gap-2 border-b border-success/20 bg-success/8 px-5 py-2.5 text-xs text-success">
                  <span className="h-2 w-2 rounded-full bg-success" />
                  A human support agent has joined this conversation.
                </div>
              )}
              {selected.status === 'RESOLVED' && (
                <p className="border-b border-line bg-surface-muted px-5 py-2 text-xs text-muted">
                  This conversation has been marked as resolved. You can submit feedback below.
                </p>
              )}

              {/* Messages Scroll Area */}
              <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
                {messages.length === 0 && (
                  <div className="max-w-md rounded-md border border-line bg-surface-muted p-5">
                    <p className="text-sm font-semibold text-ink flex items-center gap-1.5">
                      <Sparkles size={16} className="text-accent" />
                      Hello! How can we help today?
                    </p>
                    <p className="mt-2 text-xs leading-5 text-muted">
                      Ask about business hours, password reset instructions, refund requests, or order tracking guidance. Answers are verified from our knowledge base.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {suggestions.map((prompt) => (
                        <button
                          key={prompt}
                          onClick={() => void sendMessage(undefined, prompt)}
                          className="rounded-md border border-line bg-surface px-3 py-1.5 text-left text-xs text-ink hover:bg-accent-soft hover:border-accent transition"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((message) => {
                  const mine = message.senderType === 'CUSTOMER';
                  const isFailed = message.deliveryStatus === 'failed';
                  const isPending = message.deliveryStatus === 'sending';

                  return (
                    <article key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[90%] rounded-md px-4 py-3 sm:max-w-[75%] ${
                          mine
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
                            mine ? (isFailed ? 'text-danger' : 'text-white/80') : 'text-muted'
                          }`}
                        >
                          {mine ? 'You' : message.senderType === 'AI' ? 'QAssistly assistant' : message.senderType === 'AGENT' ? 'Support agent' : 'Update'}
                          <span className="font-normal normal-case tracking-normal">
                            {new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                          </span>

                          {message.senderType === 'AI' && (
                            <button
                              aria-label="Play response aloud"
                              onClick={() => speak(message.content)}
                              className="ml-auto rounded p-1 hover:bg-surface-muted transition"
                              title="Listen aloud"
                            >
                              <Volume2 size={13} />
                            </button>
                          )}
                        </div>

                        <p className="whitespace-pre-wrap text-sm leading-6">{message.content}</p>

                        {/* Delivery Status & Retry */}
                        {mine && (
                          <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px]">
                            {isPending && <span className="opacity-80">Sending...</span>}
                            {isFailed && (
                              <div className="flex items-center gap-2 text-danger">
                                <AlertCircle size={12} />
                                <span>Failed to send</span>
                                <button
                                  onClick={() => void sendMessage(undefined, undefined, message)}
                                  className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
                                >
                                  <RotateCw size={10} /> Retry
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}

                {sending && (
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <span className="dot-pulse" />
                    Checking verified knowledge base...
                  </div>
                )}
                {otherTyping && (
                  <div className="text-xs text-muted italic">A support agent is typing...</div>
                )}
              </div>

              {/* Feedback Prompt for Resolved Conversations */}
              {terminal && (
                <div className="border-t border-line bg-surface-muted px-5 py-4">
                  {feedbackDone ? (
                    <p className="text-center text-sm font-medium text-success">
                      Thanks for your feedback{feedback > 0 ? ` (${feedback}/5 stars)` : ''}.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium text-ink">How was your support experience?</p>
                          <p className="mt-1 text-xs text-muted">Your feedback helps improve our assistance.</p>
                        </div>
                        <div className="flex items-center gap-1">
                          {[1, 2, 3, 4, 5].map((rating) => (
                            <button
                              key={rating}
                              aria-label={`${rating} star rating`}
                              onClick={() => setFeedback(rating)}
                              className={rating <= feedback ? 'text-warning' : 'text-muted'}
                            >
                              <Star size={20} fill={rating <= feedback ? 'currentColor' : 'none'} />
                            </button>
                          ))}
                        </div>
                      </div>
                      <textarea
                        aria-label="Optional feedback comment"
                        value={comment}
                        onChange={(event) => setComment(event.target.value)}
                        maxLength={1000}
                        rows={2}
                        placeholder="Optional comment about your support experience..."
                        className="field-input"
                      />
                      <button
                        disabled={!feedback}
                        onClick={() => void submitFeedback()}
                        className="primary-button !py-2 text-xs"
                      >
                        Send feedback
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Message Composer */}
              {!terminal && (
                <form onSubmit={(event) => void sendMessage(event)} className="border-t border-line p-4 sm:p-5">
                  <div className="flex items-end gap-2 rounded-md border border-line bg-surface p-2 focus-within:border-accent">
                    <textarea
                      aria-label="Write a message"
                      value={draft}
                      onChange={(event) => updateDraft(event.target.value)}
                      onKeyDown={onComposerKey}
                      rows={2}
                      maxLength={4000}
                      placeholder="Write a message... (Enter to send, Shift+Enter for a new line)"
                      className="max-h-32 min-h-12 flex-1 resize-y bg-transparent px-3 py-2 text-sm text-ink outline-none placeholder:text-muted"
                    />
                    <button
                      type="button"
                      onClick={() => setVoiceCallOpen(true)}
                      aria-label="Start AI voice call"
                      className="mb-1 rounded-md p-3 text-muted hover:bg-surface-muted hover:text-accent transition"
                      title="Start voice call"
                    >
                      <Mic size={17} />
                    </button>
                    <button
                      disabled={!draft.trim() || sending}
                      type="submit"
                      aria-label="Send message"
                      className="primary-button !mb-1 !px-3.5 !py-3 !rounded-md"
                    >
                      <Send size={16} />
                    </button>
                  </div>
                  <div className="mt-2 flex justify-between text-[11px] text-muted">
                    <span className="flex items-center gap-1.5">
                      <Sparkles size={12} className="text-accent" />
                      Grounded AI with human agent handoff
                    </span>
                    <span>{draft.length}/4000</span>
                  </div>
                </form>
              )}
            </>
          )}
        </section>
      </div>

      {/* Full AI Voice Call Modal */}
      {selected && (
        <VoiceCallModal
          isOpen={voiceCallOpen}
          conversationId={selected.id}
          conversationTitle={selected.title}
          conversationStatus={selected.status}
          onClose={() => {
            setVoiceCallOpen(false);
            void loadMessages(selected.id);
            void loadConversations();
          }}
          onTranscriptUpdate={() => {
            void loadMessages(selected.id);
          }}
          onEscalated={() => {
            void loadConversations();
            void loadMessages(selected.id);
          }}
        />
      )}
    </div>
  );
}
