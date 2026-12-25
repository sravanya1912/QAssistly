import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Headset, MessageCircle, Mic, ShieldCheck, Workflow } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const features = [
  { icon: BookOpen, title: 'Grounded AI answers', text: 'Replies come strictly from approved knowledge articles. The assistant provides verified information without hallucinating.' },
  { icon: Mic, title: 'AI Voice calling & Telephony', text: 'Continuous hands-free voice calls in the browser with speech recognition, or dial in via telephone hotline +1 (800) 555-QAST.' },
  { icon: Workflow, title: 'Seamless human escalation', text: 'Customers can request a human agent anytime via text or voice. Agents receive the live transcript and handoff summary.' },
  { icon: Headset, title: 'Unified agent workspace', text: 'Agents review waiting queues, respond in real time, and coordinate using private internal notes hidden from customers.' }
];

export function HomePage() {
  const { user } = useAuth();
  const target = user?.role === 'ADMIN' ? '/admin' : user?.role === 'AGENT' ? '/agent' : '/dashboard';
  return (
    <div className="space-y-14">
      <section className="surface-card overflow-hidden px-6 py-10 sm:px-10 sm:py-14 lg:px-14">
        <div className="grid items-center gap-10 lg:grid-cols-[1.15fr_.85fr]">
          <div>
            <span className="eyebrow">Customer support</span>
            <h1 className="mt-5 max-w-2xl text-4xl font-semibold leading-[1.12] tracking-tight text-ink sm:text-5xl">Helpful answers first. A person when it matters.</h1>
            <p className="mt-5 max-w-xl text-base leading-7 text-muted">QAssistly is a focused support workspace: customers ask questions, the assistant uses approved knowledge, and agents take over with the full conversation in view.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to={user ? target : '/register'} className="primary-button">{user ? 'Open workspace' : 'Start a conversation'} <ArrowRight size={16} /></Link>
              {!user && <Link to="/login" className="secondary-button">Sign in to the demo</Link>}
            </div>
            <p className="mt-6 flex items-center gap-2 text-xs text-muted"><ShieldCheck size={14} className="text-success" /> Authenticated conversations · optional browser speech · local demo mode without an API key</p>
          </div>
          <div className="mx-auto w-full max-w-sm">
            <div className="rounded-[10px] border border-line bg-surface-muted p-4">
              <div className="flex items-center gap-3 border-b border-line pb-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-md bg-accent text-white"><MessageCircle size={17} /></span>
                <div>
                  <p className="text-sm font-semibold text-ink">Support chat</p>
                  <p className="text-xs text-muted">Demo knowledge assistant</p>
                </div>
              </div>
              <div className="space-y-3 py-4 text-sm">
                <p className="max-w-[88%] rounded-md bg-surface px-3 py-2 text-ink">How do I reset my password?</p>
                <p className="ml-auto max-w-[90%] rounded-md bg-accent px-3 py-2 text-white">Open sign-in, choose “Forgot password”, and follow the secure link sent to your email.</p>
                <p className="max-w-[88%] rounded-md bg-surface px-3 py-2 text-ink">I would like to talk to a person.</p>
              </div>
              <div className="flex items-center justify-between rounded-md border border-line bg-surface px-3 py-2 text-xs text-muted">
                <span>Write a message...</span>
                <span className="rounded-md bg-accent px-2 py-1 font-medium text-white">Send</span>
              </div>
            </div>
          </div>
        </div>
      </section>
      <section>
        <div className="mb-6">
          <span className="eyebrow">How it works</span>
          <h2 className="mt-3 text-2xl font-semibold text-ink">From first question to resolution</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">{features.map(({ icon: Icon, title, text }, index) => (
          <article key={title} className="surface-card p-6">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-accent-soft text-accent"><Icon size={18} /></span>
            <span className="mt-5 block text-xs font-semibold tracking-[.14em] text-muted">0{index + 1}</span>
            <h3 className="mt-2 text-lg font-semibold text-ink">{title}</h3>
            <p className="mt-2 text-sm leading-6 text-muted">{text}</p>
          </article>
        ))}</div>
      </section>
    </div>
  );
}
