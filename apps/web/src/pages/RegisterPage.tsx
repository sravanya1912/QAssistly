import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, UserRoundPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function RegisterPage() {
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await signUp(form.name, form.email, form.password);
      navigate('/dashboard', { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create the account.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl rounded-[10px] border border-line bg-surface p-7 sm:p-10">
      <span className="eyebrow"><UserRoundPlus size={14} /> Customer account</span>
      <h1 className="mt-4 text-3xl font-semibold text-ink">Create an account</h1>
      <p className="mt-2 text-muted">Registration opens a private customer workspace. Agent and administrator accounts are created by an administrator.</p>
      <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
        <label className="field-label">Full name
          <input autoComplete="name" required minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="field-input" />
        </label>
        <label className="field-label">Email address
          <input autoComplete="email" required type="email" maxLength={254} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className="field-input" />
        </label>
        <label className="field-label">Password
          <input autoComplete="new-password" required type="password" minLength={10} maxLength={128} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="field-input" />
          <span className="mt-1 block text-xs font-normal text-muted">Use at least 10 characters.</span>
        </label>
        {error && <p role="alert" className="notice-error">{error}</p>}
        <button disabled={busy} type="submit" className="primary-button w-full">{busy ? 'Creating account...' : 'Create account'} <ArrowRight size={16} /></button>
      </form>
      <p className="mt-6 text-sm text-muted">Already registered? <Link className="font-medium text-accent hover:text-accent-hover" to="/login">Sign in</Link></p>
    </div>
  );
}
