import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Field, Logo, useAction } from '../components/ui';
import { useSession } from '../lib/session';
import { AUTH_MODE, DEMO, login, openDemo } from '../services/auth';
import { demoEnabled } from '../services/firebase';

export default function Login() {
  const { user, refresh } = useSession();
  const nav = useNavigate();
  const run = useAction();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/app" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const u = await run(() => login(email, password));
    setBusy(false);
    if (u) { await refresh(); nav(u.role === 'kitchen' ? '/app/kitchen' : '/app/dashboard'); }
  };
  const demo = async () => {
    const u = await run(openDemo);
    if (u) { await refresh(); nav('/app/dashboard'); }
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
          <button disabled={busy} className="btn-primary w-full py-3">{busy ? 'Logging in…' : 'Log in'}</button>
          <p className="text-xs text-slate-500 text-center">Forgot your password? {AUTH_MODE === 'firebase' ? 'Ask your restaurant owner to send you a reset email from Staff.' : 'Ask your restaurant owner to reset it from Staff.'}</p>
        </form>
        {demoEnabled && <div className="card p-4 mt-3 text-sm">
          <p className="font-black">Just looking?</p>
          <p className="text-slate-500">Demo login: <code>{DEMO.email}</code> / <code>{DEMO.password}</code>.{AUTH_MODE === 'local' && <> Staff demo logins (e.g. <code>kitchen@udupisagar.in</code>) use the same password.</>}</p>
          <button onClick={demo} className="btn-dark w-full mt-3">Open demo restaurant</button>
        </div>}
        <p className="text-center text-sm mt-4">New restaurant? <Link to="/register" className="font-black text-brand">Register here</Link></p>
      </div>
    </div>
  );
}
