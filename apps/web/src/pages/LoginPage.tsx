import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, KeyRound, RotateCcw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';

export function LoginPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Forgot password flow state
  const [showForgot, setShowForgot] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const user = await signIn(email, password);
      navigate(user.role === 'ADMIN' ? '/admin' : user.role === 'AGENT' ? '/agent' : '/dashboard', { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function fillDemo(demoEmail: string) {
    setEmail(demoEmail);
    setPassword('DemoOnly123!');
    setError('');
  }

  async function handleRequestReset(e: FormEvent) {
    e.preventDefault();
    setForgotMsg('');
    setForgotError('');
    setForgotBusy(true);
    try {
      const res = await api<{ message: string; resetToken?: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: forgotEmail })
      });
      setForgotMsg(res.message);
      if (res.resetToken) {
        setResetToken(res.resetToken);
      }
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Failed to request reset');
    } finally {
      setForgotBusy(false);
    }
  }

  async function handleResetSubmit(e: FormEvent) {
    e.preventDefault();
    setForgotMsg('');
    setForgotError('');
    setForgotBusy(true);
    try {
      const res = await api<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: resetToken, newPassword })
      });
      setForgotMsg(res.message);
      setTimeout(() => {
        setShowForgot(false);
        setPassword(newPassword);
      }, 1500);
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setForgotBusy(false);
    }
  }

  return (
    <div className="mx-auto grid max-w-5xl overflow-hidden rounded-[10px] border border-line bg-surface md:grid-cols-[1.05fr_.95fr]">
      <section className="hidden min-h-[480px] flex-col justify-between bg-surface-muted p-10 md:flex">
        <span className="eyebrow">Support workspace</span>
        <div>
          <h1 className="max-w-sm text-4xl font-semibold leading-tight text-ink">Sign in to continue a conversation.</h1>
          <p className="mt-4 max-w-sm leading-7 text-muted">Customers, agents, and administrators each open the workspace that matches their role.</p>
        </div>
        <p className="text-sm text-muted">Local demo accounts are pre-configured below for rapid role-based testing.</p>
      </section>
      <section className="p-7 sm:p-10">
        <span className="eyebrow"><KeyRound size={14} /> Sign in</span>
        <h2 className="mt-4 text-3xl font-semibold text-ink">Welcome back</h2>
        <p className="mt-2 text-sm text-muted">Use your account to open customer chat, the agent inbox, or admin operations.</p>

        {!showForgot ? (
          <>
            <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
              <label className="field-label">Email address
                <input autoComplete="email" required type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="field-input" />
              </label>
              <label className="field-label">
                <div className="flex items-center justify-between">
                  <span>Password</span>
                  <button type="button" onClick={() => { setShowForgot(true); setForgotEmail(email); }} className="text-xs text-accent hover:underline">
                    Forgot password?
                  </button>
                </div>
                <input autoComplete="current-password" required minLength={10} type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="field-input" />
              </label>
              {error && <p role="alert" className="notice-error">{error}</p>}
              <button disabled={busy} type="submit" className="primary-button w-full">{busy ? 'Signing in...' : 'Sign in'} <ArrowRight size={16} /></button>
            </form>
            <p className="mt-6 text-sm text-muted">New to QAssistly? <Link className="font-medium text-accent hover:text-accent-hover" to="/register">Create an account</Link></p>

            <div className="mt-8 rounded-md border border-line bg-surface-muted p-4 text-xs leading-6 text-muted">
              <strong className="text-ink">Quick demo credentials (click to fill):</strong>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => fillDemo('customer1@qassistly.dev')} className="rounded border border-line bg-surface px-2 py-1 text-ink hover:bg-surface-muted">Customer 1</button>
                <button type="button" onClick={() => fillDemo('customer2@qassistly.dev')} className="rounded border border-line bg-surface px-2 py-1 text-ink hover:bg-surface-muted">Customer 2</button>
                <button type="button" onClick={() => fillDemo('agent1@qassistly.dev')} className="rounded border border-line bg-surface px-2 py-1 text-ink hover:bg-surface-muted">Agent 1 (Sarah)</button>
                <button type="button" onClick={() => fillDemo('agent2@qassistly.dev')} className="rounded border border-line bg-surface px-2 py-1 text-ink hover:bg-surface-muted">Agent 2 (Marcus)</button>
                <button type="button" onClick={() => fillDemo('admin@qassistly.dev')} className="rounded border border-line bg-surface px-2 py-1 text-ink hover:bg-surface-muted">Admin</button>
              </div>
              <div className="mt-2 text-muted">Password: <code className="text-ink">DemoOnly123!</code></div>
            </div>
          </>
        ) : (
          <div className="mt-6 rounded-lg border border-line bg-surface-muted p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-ink flex items-center gap-2"><RotateCcw size={16} /> Reset Password</h3>
              <button type="button" onClick={() => setShowForgot(false)} className="text-xs text-muted hover:text-ink">Cancel</button>
            </div>
            {!resetToken ? (
              <form onSubmit={handleRequestReset} className="mt-4 space-y-4">
                <p className="text-xs text-muted">Enter your account email to receive a password reset token.</p>
                <label className="field-label">Email
                  <input type="email" required value={forgotEmail} onChange={(e) => setForgotEmail(e.target.value)} className="field-input" />
                </label>
                {forgotError && <p className="notice-error">{forgotError}</p>}
                {forgotMsg && <p className="text-xs text-emerald-600">{forgotMsg}</p>}
                <button type="submit" disabled={forgotBusy} className="primary-button w-full">{forgotBusy ? 'Sending...' : 'Request Reset Token'}</button>
              </form>
            ) : (
              <form onSubmit={handleResetSubmit} className="mt-4 space-y-4">
                <p className="text-xs text-muted">Reset token generated. Enter a new password to complete reset.</p>
                <label className="field-label">Reset Token
                  <input type="text" required value={resetToken} onChange={(e) => setResetToken(e.target.value)} className="field-input text-xs" />
                </label>
                <label className="field-label">New Password
                  <input type="password" required minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="At least 10 chars, uppercase, lowercase, digit" className="field-input" />
                </label>
                {forgotError && <p className="notice-error">{forgotError}</p>}
                {forgotMsg && <p className="text-xs text-emerald-600">{forgotMsg}</p>}
                <button type="submit" disabled={forgotBusy} className="primary-button w-full">{forgotBusy ? 'Updating...' : 'Set New Password'}</button>
              </form>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
