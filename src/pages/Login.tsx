import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Field, Logo, useAction } from '../components/ui';
import { useSession } from '../lib/session';
import { login } from '../services/auth';
import { authClient } from '../services/neon-client';

export default function Login() {
  const { user, refresh } = useSession();
  const nav = useNavigate();
  const run = useAction();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [socialBusy, setSocialBusy] = useState(false);
  if (user) return <Navigate to="/app" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const u = await run(() => login(email, password));
    setBusy(false);
    if (u) { await refresh(); nav(u.role === 'kitchen' ? '/app/kitchen' : '/app/dashboard'); }
  };


  return (
    <div className="min-h-dvh grid place-items-center p-4">
      <div className="w-full max-w-md">
        <Link to="/" className="flex justify-center"><Logo /></Link>
        <form onSubmit={submit} className="card p-6 mt-6 space-y-4">
          <div>
            <h1 className="font-display text-3xl font-black">Log in</h1>
            <p className="text-sm text-slate-500">For restaurant owners and staff.</p>
          </div>
          <Field label="Email"><input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Password"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <button disabled={busy || socialBusy} className="btn-primary w-full py-3">{busy ? 'Logging in…' : 'Log in'}</button>
          <div className="relative py-1 text-center text-xs text-slate-400"><span className="bg-white px-2">or</span></div>
          <button type="button" disabled={busy || socialBusy} className="btn-ghost w-full py-3" onClick={async () => {
            setSocialBusy(true);
            try {
              const result = await authClient.signIn.social({ provider: 'google', callbackURL: window.location.origin + '/app' });
              if (result.error) throw new Error(result.error.message || 'Google sign-in failed');
            } catch (error) {
              await run(async () => { throw error; });
            } finally { setSocialBusy(false); }
          }}>{socialBusy ? 'Connecting to Google…' : 'Continue with Google'}</button>
          <p className="text-xs text-slate-500 text-center">Forgot your password? Ask your restaurant owner to send you a password reset email from Staff.</p>
        </form>
        <p className="text-center text-sm mt-4">New restaurant? <Link to="/register" className="font-black text-brand">Register here</Link></p>
      </div>
    </div>
  );
}
