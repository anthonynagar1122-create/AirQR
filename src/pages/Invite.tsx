import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Field, Logo, useAction } from '../components/ui';
import { authClient } from '../services/neon-client';
import { db } from '../services/db';
import { useSession } from '../lib/session';

type Invite = { email: string; name: string; role: string; expires_at: string; restaurant_name: string };

export default function InvitePage() {
  const { token = '' } = useParams();
  const { refresh } = useSession();
  const navigate = useNavigate();
  const run = useAction();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [loading, setLoading] = useState(true);
  const [existing, setExisting] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  useEffect(() => {
    let active = true;
    db.getStaffInvite(token).then((value) => {
      if (!active) return;
      setInvite(value);
      setEmail(value.email);
    }).catch(() => {
      if (active) setInvite(null);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [token]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < 8) return run(async () => { throw new Error('Password must contain at least 8 characters'); });
    if (!existing && password !== confirm) return run(async () => { throw new Error('Passwords do not match'); });
    if (!invite) return;
    const accepted = await run(async () => {
      if (existing) {
        const signedIn = await authClient.signIn.email({ email: invite.email, password });
        if (signedIn.error) throw new Error(signedIn.error.message || 'Could not sign in');
      } else {
        const signedUp = await authClient.signUp.email({ email: invite.email, password, name: invite.name });
        if (signedUp.error) throw new Error(signedUp.error.message || 'Could not create your account. Try the existing-account option if you already registered.');
      }
      return db.acceptStaffInvite(token);
    }, 'Restaurant access activated');
    if (accepted) {
      await refresh();
      navigate('/app/dashboard', { replace: true });
    }
  };

  return (
    <div className="min-h-dvh grid place-items-center p-4">
      <div className="w-full max-w-md">
        <Link to="/" className="flex justify-center"><Logo /></Link>
        <div className="card p-6 mt-6">
          {loading ? <p className="text-sm text-slate-500">Checking invitation…</p> : !invite ? (
            <>
              <h1 className="font-display text-2xl font-black">Invitation unavailable</h1>
              <p className="text-sm text-slate-500 mt-2">This invitation is invalid, expired, or has already been accepted. Ask the restaurant owner to send a new one.</p>
              <Link to="/login" className="btn-primary block text-center mt-4">Go to login</Link>
            </>
          ) : (
            <>
              <h1 className="font-display text-2xl font-black">Join {invite.restaurant_name}</h1>
              <p className="text-sm text-slate-500 mt-2">You are invited as <strong>{invite.role}</strong>. The invitation is for {invite.email}.</p>
              <div className="flex rounded-full bg-slate-100 p-1 mt-4">
                <button type="button" className={'flex-1 rounded-full py-2 text-xs font-bold ' + (!existing ? 'bg-white shadow' : '')} onClick={() => setExisting(false)}>Create account</button>
                <button type="button" className={'flex-1 rounded-full py-2 text-xs font-bold ' + (existing ? 'bg-white shadow' : '')} onClick={() => setExisting(true)}>I already have an account</button>
              </div>
              <form onSubmit={submit} className="space-y-3 mt-4">
                <Field label="Email"><input className="input" value={email} disabled readOnly /></Field>
                <Field label="Password"><input className="input" type="password" autoComplete={existing ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required /></Field>
                {!existing && <Field label="Confirm password"><input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>}
                <button className="btn-primary w-full py-3" type="submit">{existing ? 'Sign in and join restaurant' : 'Create account and join'}</button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
