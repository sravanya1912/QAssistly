import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  Volume2,
  VolumeX,
  Headphones,
  Sparkles,
  ShieldAlert,
  Clock,
  X,
  RefreshCw,
  PhoneCall
} from 'lucide-react';
import { api } from '../services/api';

type VoiceCallModalProps = {
  conversationId: string;
  conversationTitle: string;
  conversationStatus?: string;
  isOpen: boolean;
  onClose: () => void;
  onEscalated?: () => void;
  onTranscriptUpdate?: () => void;
};

type SpeechRecognitionResult = { 0: { transcript: string }; isFinal: boolean };
type SpeechRecognitionEvent = { resultIndex: number; results: ArrayLike<SpeechRecognitionResult> };
type BrowserRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type WindowWithRecognition = Window & {
  SpeechRecognition?: new () => BrowserRecognition;
  webkitSpeechRecognition?: new () => BrowserRecognition;
};

type TranscriptEntry = {
  id: string;
  sender: 'customer' | 'ai' | 'system';
  text: string;
  time: string;
  isInterim?: boolean;
};

type CallState = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'escalated' | 'ended' | 'error';

export function VoiceCallModal({
  conversationId,
  conversationTitle,
  conversationStatus,
  isOpen,
  onClose,
  onEscalated,
  onTranscriptUpdate
}: VoiceCallModalProps) {
  const [callState, setCallState] = useState<CallState>('connecting');
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [interimSpeech, setInterimSpeech] = useState('');
  const [activeTab, setActiveTab] = useState<'call' | 'phone'>('call');
  const [errorMessage, setErrorMessage] = useState('');
  const [hasEscalated, setHasEscalated] = useState(false);

  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement>(null);
  const isSpeakingRef = useRef(false);
  const turnTimeoutRef = useRef<number | null>(null);
  const isClosingRef = useRef(false);
  const finalUtteranceRef = useRef('');

  // 1. Audio Cleanup function
  const cleanupAudioResources = useCallback(() => {
    // Stop Speech Recognition
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.onspeechstart = null;
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    // Cancel any active SpeechSynthesis
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    isSpeakingRef.current = false;

    // Release microphone tracks
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      mediaStreamRef.current = null;
    }

    // Clear timers
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (turnTimeoutRef.current) {
      clearTimeout(turnTimeoutRef.current);
      turnTimeoutRef.current = null;
    }
  }, []);

  // 2. Play AI Speech using Web Speech API
  const speakAIResponse = useCallback(
    (text: string, onDone?: () => void) => {
      if (!('speechSynthesis' in window)) {
        onDone?.();
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = 1.05;
      utterance.pitch = 1.0;

      // Select natural voice if available
      const voices = window.speechSynthesis.getVoices();
      const preferred = voices.find(
        (v) => (v.name.includes('Google') || v.name.includes('Natural') || v.name.includes('Samantha') || v.lang.startsWith('en')) && !v.name.includes('Bad')
      );
      if (preferred) utterance.voice = preferred;

      utterance.onstart = () => {
        isSpeakingRef.current = true;
        setCallState('speaking');
      };

      utterance.onend = () => {
        isSpeakingRef.current = false;
        if (!isClosingRef.current) {
          setCallState(isMuted ? 'muted' : 'listening');
          onDone?.();
        }
      };

      utterance.onerror = () => {
        isSpeakingRef.current = false;
        if (!isClosingRef.current) {
          setCallState(isMuted ? 'muted' : 'listening');
          onDone?.();
        }
      };

      window.speechSynthesis.speak(utterance);
    },
    [isMuted]
  );

  // 3. Process Customer Voice Turn with Backend
  const submitVoiceTurn = useCallback(
    async (spokenText: string) => {
      const clean = spokenText.trim();
      if (!clean || isClosingRef.current) return;

      // Add to transcript
      const nowStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      setTranscript((prev) => [
        ...prev,
        { id: `c-${Date.now()}`, sender: 'customer', text: clean, time: nowStr }
      ]);
      setInterimSpeech('');
      setCallState('thinking');

      try {
        const result = await api<{
          success: boolean;
          response: string;
          shouldEscalate: boolean;
          escalationReason: string | null;
        }>(`/api/voice/conversations/${conversationId}/turn`, {
          method: 'POST',
          body: JSON.stringify({ transcript: clean })
        });

        const aiTimeStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        setTranscript((prev) => [
          ...prev,
          { id: `ai-${Date.now()}`, sender: 'ai', text: result.response, time: aiTimeStr }
        ]);

        if (result.shouldEscalate) {
          setHasEscalated(true);
          onEscalated?.();
          speakAIResponse(result.response, () => {
            setCallState('escalated');
          });
        } else {
          speakAIResponse(result.response);
        }

        onTranscriptUpdate?.();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI could not process your voice request.';
        setErrorMessage(msg);
        setCallState(isMuted ? 'muted' : 'listening');
      }
    },
    [conversationId, isMuted, onEscalated, onTranscriptUpdate, speakAIResponse]
  );

  // 4. Initialize Speech Recognition & Microphone Stream
  const initSpeechRecognition = useCallback(async () => {
    isClosingRef.current = false;
    setErrorMessage('');
    setCallState('connecting');

    const host = window as WindowWithRecognition;
    const Recognition = host.SpeechRecognition ?? host.webkitSpeechRecognition;

    if (!Recognition) {
      setErrorMessage('Speech recognition is not supported in this browser. Please use Google Chrome, Edge, or Safari.');
      setCallState('error');
      return;
    }

    try {
      // Prompt for microphone permission cleanly
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const recognition = new Recognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      // Interruption handling: if customer begins speaking while AI speaks, stop AI immediately!
      recognition.onspeechstart = () => {
        if (isSpeakingRef.current) {
          window.speechSynthesis.cancel();
          isSpeakingRef.current = false;
          setCallState('listening');
        }
      };

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        if (isClosingRef.current) return;

        let interim = '';
        let finalChunk = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalChunk += event.results[i][0].transcript + ' ';
          } else {
            interim += event.results[i][0].transcript;
          }
        }

        if (interim) {
          setInterimSpeech(interim);
          // If customer is actively speaking, reset any pending silence timer
          if (turnTimeoutRef.current) {
            clearTimeout(turnTimeoutRef.current);
            turnTimeoutRef.current = null;
          }
          // If customer speaks, interrupt AI audio immediately
          if (isSpeakingRef.current) {
            window.speechSynthesis.cancel();
            isSpeakingRef.current = false;
            setCallState('listening');
          }
        }

        if (finalChunk.trim()) {
          finalUtteranceRef.current = (finalUtteranceRef.current + ' ' + finalChunk).trim();
          setInterimSpeech('');

          // Debounce turn submission by 1.6 seconds of silence for natural pauses and sentence completion
          if (turnTimeoutRef.current) clearTimeout(turnTimeoutRef.current);
          turnTimeoutRef.current = window.setTimeout(() => {
            const utterance = finalUtteranceRef.current;
            finalUtteranceRef.current = '';
            if (utterance.trim()) {
              void submitVoiceTurn(utterance);
            }
          }, 1600);
        }
      };

      recognition.onerror = (event: { error: string }) => {
        if (isClosingRef.current) return;
        if (event.error === 'not-allowed') {
          setErrorMessage('Microphone access was denied. Please allow microphone permissions in your browser settings.');
          setCallState('error');
        } else if (event.error !== 'no-speech') {
          // ignore transient no-speech, report others
          setErrorMessage(`Audio recognition error: ${event.error}`);
        }
      };

      recognition.onend = () => {
        // Auto-restart recognition while call is active and unmuted
        if (!isClosingRef.current && callState !== 'ended' && callState !== 'error' && !isMuted) {
          try {
            recognition.start();
          } catch {
            // Already active or stopped
          }
        }
      };

      recognitionRef.current = recognition;
      recognition.start();

      setCallState('listening');

      // Greet the customer verbally on call start
      const welcome = "Hello! Welcome to QAssistly. How can I help you today?";
      const nowStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      setTranscript([
        { id: `welcome-${Date.now()}`, sender: 'ai', text: welcome, time: nowStr }
      ]);
      speakAIResponse(welcome);

      // Start duration timer
      setDuration(0);
      timerRef.current = window.setInterval(() => {
        setDuration((d) => d + 1);
      }, 1000);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setErrorMessage('Microphone permission was denied. Please grant microphone access to start the voice call.');
      } else {
        setErrorMessage('Could not initialize microphone. Please check your audio devices.');
      }
      setCallState('error');
    }
  }, [callState, isMuted, speakAIResponse, submitVoiceTurn]);

  // Start call when modal opens
  useEffect(() => {
    if (isOpen) {
      void initSpeechRecognition();
    } else {
      isClosingRef.current = true;
      cleanupAudioResources();
      setCallState('ended');
    }
    return () => {
      isClosingRef.current = true;
      cleanupAudioResources();
    };
  }, [isOpen, initSpeechRecognition, cleanupAudioResources]);

  // Sync with external conversation status updates
  useEffect(() => {
    if (['WAITING_FOR_AGENT', 'AGENT_ACTIVE'].includes(conversationStatus ?? '')) {
      setHasEscalated(true);
      cleanupAudioResources();
      setCallState('escalated');
    }
  }, [conversationStatus, cleanupAudioResources]);

  // Auto-scroll transcript
  useEffect(() => {
    if (transcriptScrollRef.current) {
      transcriptScrollRef.current.scrollTop = transcriptScrollRef.current.scrollHeight;
    }
  }, [transcript, interimSpeech]);

  // Mute / Unmute handler
  const toggleMute = () => {
    if (isMuted) {
      setIsMuted(false);
      setCallState('listening');
      try {
        recognitionRef.current?.start();
      } catch {
        // already started
      }
    } else {
      setIsMuted(true);
      setCallState('muted');
      try {
        recognitionRef.current?.stop();
      } catch {
        // already stopped
      }
    }
  };

  // Explicit Human Escalation
  const requestHumanAgent = async () => {
    try {
      setCallState('thinking');
      await api<{ conversation: { status: string } }>(
        `/api/conversations/${conversationId}/handoff`,
        { method: 'POST' }
      );
      setHasEscalated(true);
      onEscalated?.();
      const message = "I have transferred you to our human support queue. An agent will be with you shortly.";
      setTranscript((prev) => [
        ...prev,
        { id: `sys-${Date.now()}`, sender: 'system', text: message, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }
      ]);
      speakAIResponse(message, () => {
        setCallState('escalated');
      });
    } catch {
      setErrorMessage('Could not request a human agent right now.');
      setCallState('listening');
    }
  };

  // End Call
  const handleEndCall = () => {
    isClosingRef.current = true;
    cleanupAudioResources();
    setCallState('ended');
    onClose();
  };

  if (!isOpen) return null;

  const formatTimer = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remainder = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${remainder.toString().padStart(2, '0')}`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-call-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-fade-in"
    >
      <div className="relative flex h-[620px] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        {/* Top Header */}
        <header className="flex items-center justify-between border-b border-line bg-surface-muted px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-white shadow-sm">
              <Headphones size={18} />
            </span>
            <div>
              <h2 id="voice-call-title" className="text-base font-semibold text-ink">
                AI Voice Customer Support
              </h2>
              <p className="flex items-center gap-2 text-xs text-muted">
                <span className="inline-block h-2 w-2 rounded-full bg-success animate-pulse" />
                Live In-App Session · {conversationTitle}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-mono text-muted">
              <Clock size={13} />
              <span>{formatTimer(duration)}</span>
            </div>
            <button
              onClick={handleEndCall}
              aria-label="Close voice call modal"
              className="rounded-full p-1.5 text-muted hover:bg-surface hover:text-ink transition"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {/* Tab switch: Voice Call vs Phone PSTN Info */}
        <div className="flex border-b border-line bg-surface px-6 text-xs font-medium text-muted">
          <button
            onClick={() => setActiveTab('call')}
            className={`border-b-2 py-2.5 px-3 transition ${
              activeTab === 'call' ? 'border-accent text-accent font-semibold' : 'border-transparent hover:text-ink'
            }`}
          >
            In-App Voice Call
          </button>
          <button
            onClick={() => setActiveTab('phone')}
            className={`flex items-center gap-1.5 border-b-2 py-2.5 px-3 transition ${
              activeTab === 'phone' ? 'border-accent text-accent font-semibold' : 'border-transparent hover:text-ink'
            }`}
          >
            <PhoneCall size={13} />
            Dial-In Telephone Line (PSTN)
          </button>
        </div>

        {/* Main Content Area */}
        {activeTab === 'call' ? (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Visualizer & Status Center */}
            <div className="flex flex-col items-center justify-center border-b border-line bg-gradient-to-b from-canvas/40 to-surface py-6 px-4 text-center">
              {/* Dynamic Animated Status Visualizer */}
              <div className="relative flex h-24 w-24 items-center justify-center">
                {callState === 'listening' && (
                  <>
                    <span className="absolute h-24 w-24 rounded-full bg-accent/20 animate-ping opacity-60" />
                    <span className="absolute h-20 w-20 rounded-full bg-accent/30 animate-pulse" />
                    <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-accent text-white shadow-lg">
                      <Mic size={28} />
                    </div>
                  </>
                )}

                {callState === 'speaking' && (
                  <>
                    <span className="absolute h-24 w-24 rounded-full bg-success/20 animate-pulse" />
                    <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-success text-white shadow-lg">
                      <Volume2 size={28} className="animate-bounce" />
                    </div>
                  </>
                )}

                {callState === 'thinking' && (
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-accent/80 text-white shadow-lg animate-spin">
                    <RefreshCw size={26} />
                  </div>
                )}

                {callState === 'muted' && (
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-danger/90 text-white shadow-lg">
                    <MicOff size={26} />
                  </div>
                )}

                {callState === 'escalated' && (
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-warning text-white shadow-lg animate-pulse">
                    <ShieldAlert size={26} />
                  </div>
                )}

                {(callState === 'connecting' || callState === 'ended' || callState === 'error') && (
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-muted/60 text-white shadow-lg">
                    <Headphones size={26} />
                  </div>
                )}
              </div>

              {/* Status Label */}
              <div className="mt-3">
                {callState === 'connecting' && <p className="text-sm font-medium text-muted">Connecting microphone and AI audio...</p>}
                {callState === 'listening' && (
                  <div>
                    <p className="text-sm font-semibold text-accent">
                      Listening to you... <span className="font-normal text-xs text-muted block mt-0.5">Speak naturally or ask any support question</span>
                    </p>
                    <div className="mt-2 flex items-center justify-center gap-1">
                      <span className="inline-block h-2 w-1 rounded-full bg-accent animate-pulse" />
                      <span className="inline-block h-5 w-1 rounded-full bg-accent animate-pulse [animation-delay:150ms]" />
                      <span className="inline-block h-3 w-1 rounded-full bg-accent animate-pulse [animation-delay:300ms]" />
                      <span className="inline-block h-6 w-1 rounded-full bg-accent animate-pulse [animation-delay:75ms]" />
                      <span className="inline-block h-2 w-1 rounded-full bg-accent animate-pulse [animation-delay:200ms]" />
                    </div>
                  </div>
                )}
                {callState === 'thinking' && (
                  <p className="text-sm font-medium text-ink flex items-center justify-center gap-1.5">
                    <Sparkles size={14} className="text-accent animate-spin" />
                    Searching knowledge base & thinking...
                  </p>
                )}
                {callState === 'speaking' && (
                  <div>
                    <p className="text-sm font-semibold text-success">
                      AI Assistant speaking <span className="font-normal text-xs text-muted block mt-0.5">Start talking anytime to interrupt</span>
                    </p>
                    <div className="mt-2 flex items-center justify-center gap-1">
                      <span className="inline-block h-3 w-1 rounded-full bg-success animate-pulse [animation-delay:100ms]" />
                      <span className="inline-block h-6 w-1 rounded-full bg-success animate-pulse [animation-delay:250ms]" />
                      <span className="inline-block h-4 w-1 rounded-full bg-success animate-pulse [animation-delay:75ms]" />
                      <span className="inline-block h-7 w-1 rounded-full bg-success animate-pulse [animation-delay:200ms]" />
                      <span className="inline-block h-3 w-1 rounded-full bg-success animate-pulse [animation-delay:150ms]" />
                    </div>
                  </div>
                )}
                {callState === 'muted' && (
                  <p className="text-sm font-medium text-danger">Microphone is muted. Click unmute to speak.</p>
                )}
                {callState === 'escalated' && (
                  <p className="text-sm font-medium text-warning flex items-center justify-center gap-1">
                    <ShieldAlert size={14} /> Transferred to human support queue
                  </p>
                )}
                {callState === 'error' && (
                  <p className="text-sm font-medium text-danger">{errorMessage || 'Audio connection error.'}</p>
                )}
              </div>

              {/* Live Interim Speech Bubble */}
              {interimSpeech && (
                <div className="mt-3 max-w-md rounded-full border border-accent/30 bg-accent-soft px-4 py-1.5 text-xs italic text-accent animate-pulse">
                  "{interimSpeech}..."
                </div>
              )}
            </div>

            {/* Synchronized Live Transcript Area */}
            <div
              ref={transcriptScrollRef}
              className="flex-1 space-y-3 overflow-y-auto p-5 text-sm"
              tabIndex={0}
              aria-label="Live conversation transcript"
            >
              <div className="text-center">
                <span className="rounded-full bg-surface-muted px-3 py-1 text-[11px] font-medium text-muted">
                  Call transcript begins
                </span>
              </div>
              {transcript.map((item) => (
                <div
                  key={item.id}
                  className={`flex ${
                    item.sender === 'customer'
                      ? 'justify-end'
                      : item.sender === 'system'
                      ? 'justify-center'
                      : 'justify-start'
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-2.5 text-xs sm:text-sm ${
                      item.sender === 'customer'
                        ? 'bg-accent text-white'
                        : item.sender === 'system'
                        ? 'border border-warning/30 bg-warning/10 text-ink text-center text-xs'
                        : 'border border-line bg-surface-muted text-ink'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-3 text-[10px] opacity-75">
                      <span className="font-semibold uppercase tracking-wider">
                        {item.sender === 'customer'
                          ? 'You (Spoken)'
                          : item.sender === 'system'
                          ? 'Notice'
                          : 'QAssistly Assistant'}
                      </span>
                      <span>{item.time}</span>
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{item.text}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom Call Controls */}
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-muted px-6 py-4">
              <div className="flex items-center gap-2">
                <button
                  onClick={toggleMute}
                  className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition shadow-sm ${
                    isMuted
                      ? 'bg-danger text-white hover:bg-danger/90'
                      : 'border border-line bg-surface text-ink hover:bg-surface-muted'
                  }`}
                >
                  {isMuted ? <MicOff size={15} /> : <Mic size={15} />}
                  {isMuted ? 'Unmute' : 'Mute'}
                </button>

                {callState === 'speaking' && (
                  <button
                    onClick={() => {
                      window.speechSynthesis.cancel();
                      isSpeakingRef.current = false;
                      setCallState('listening');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 text-xs font-medium text-muted hover:text-ink transition"
                  >
                    <VolumeX size={14} />
                    Stop speaking
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleEndCall}
                  className="secondary-button !rounded-full !px-3.5 !py-2 text-xs"
                  title="Close voice session and continue in text chat"
                >
                  Switch to Text
                </button>

                {!hasEscalated && (
                  <button
                    onClick={() => void requestHumanAgent()}
                    className="secondary-button !rounded-full !px-4 !py-2 text-xs"
                    title="Transfer voice call to a human support agent"
                  >
                    <Headphones size={15} className="text-accent" />
                    Speak to Human
                  </button>
                )}

                <button
                  onClick={handleEndCall}
                  className="inline-flex items-center gap-2 rounded-full bg-danger px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-danger/90 transition"
                >
                  <PhoneOff size={16} />
                  End Call
                </button>
              </div>
            </footer>
          </div>
        ) : (
          /* Telephone Dial-In Tab */
          <div className="flex flex-1 flex-col justify-between p-6">
            <div className="space-y-4">
              <div className="rounded-xl border border-line bg-surface-muted p-5">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-success/15 text-success">
                    <PhoneCall size={20} />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-ink">Direct Telephone Access (PSTN)</h3>
                    <p className="text-xs text-muted">Call our support system from any mobile or landline phone</p>
                  </div>
                </div>

                <div className="mt-4 rounded-lg border border-line bg-surface p-4 text-center">
                  <p className="text-xs text-muted uppercase tracking-widest font-semibold">Toll-Free Support Line</p>
                  <p className="mt-1 text-2xl font-bold tracking-tight text-ink font-mono">+1 (800) 555-QAST</p>
                  <p className="mt-1 text-xs text-muted">+1 (800) 555-7278 · Available Mon-Fri, 9am-5pm ET</p>
                </div>
              </div>

              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted">Interactive Voice Menu</h4>
                <div className="grid gap-2 text-xs">
                  <div className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-soft font-bold text-accent">1</span>
                    <p className="text-ink"><strong>Press 1:</strong> AI Voice Assistant (instant knowledge retrieval over the telephone)</p>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-soft font-bold text-accent">2</span>
                    <p className="text-ink"><strong>Press 2:</strong> Live Human Support Agent queue</p>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-soft font-bold text-accent">3</span>
                    <p className="text-ink"><strong>Press 3:</strong> Support hours and general company information</p>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-line bg-surface-muted p-4 text-xs text-muted leading-relaxed">
                <p className="font-semibold text-ink mb-1">Telephony Gateway Boundary</p>
                Telephony requests connect via our active webhook endpoint at <code className="text-ink font-mono bg-surface px-1.5 py-0.5 rounded">/api/voice/telephony-webhook</code>. Incoming calls automatically populate the agent queue when option 2 is chosen.
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-line">
              <button
                onClick={() => setActiveTab('call')}
                className="primary-button !rounded-full !px-5 text-xs"
              >
                Return to Browser Voice Call
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
