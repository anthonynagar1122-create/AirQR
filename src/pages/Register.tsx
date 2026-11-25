import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Field, Logo, useAction } from '../components/ui';
import { useSession } from '../lib/session';
import { registerRestaurant, type RegisterInput } from '../services/auth';

export default function Register() {
  const { user, refresh } = useSession();
  const nav = useNavigate();
  const run = useAction();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<RegisterInput & { confirm: string; agree: boolean }>({
    businessName: '', type: 'restaurant', city: '', address: '', phone: '', ownerName: '', email: '', password: '',
    confirm: '', tables: 6, sampleMenu: true, agree: false,
  });
  if (user) return <Navigate to="/app" replace />;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== f.confirm) return run(async () => { throw new Error('Passwords do not match'); });
    if (!/^\d{10}$/.test(f.phone.replace(/\D/g, '').slice(-10))) return run(async () => { throw new Error('Enter a valid 10-digit phone number'); });
    setBusy(true);
    const u = await run(() => registerRestaurant(f), 'Restaurant registered 🎉');
    setBusy(false);
    if (u) { await refresh(); nav('/app/settings?welcome=1'); }
  };

  return (
    <div className="min-h-dvh p-4 py-8">
      <div className="w-full max-w-2xl mx-auto">
        <Link to="/" className="flex justify-center"><Logo /></Link>
        <form onSubmit={submit} className="card p-6 mt-6 space-y-5">
          <div>
            <h1 className="font-display text-3xl font-black">Register your restaurant</h1>
            <p className="text-sm text-slate-500">One account per business. You'll add your staff logins after this.</p>
          </div>
          <fieldset className="grid sm:grid-cols-2 gap-3">
            <legend className="font-black mb-2">Business</legend>
            <div className="sm:col-span-2"><Field label="Restaurant / cafe name"><input className="input" required value={f.businessName} onChange={(e) => set('businessName', e.target.value)} placeholder="Udupi Sagar" /></Field></div>
            <Field label="Type">
              <select className="input" value={f.type} onChange={(e) => set('type', e.target.value as RegisterInput['type'])}>
                <option value="restaurant">Restaurant</option><option value="cafe">Cafe</option><option value="qsr">Quick service</option>
                <option value="bar">Bar / Pub</option><option value="bakery">Bakery</option>
              </select>
            </Field>
            <Field label="City"><input className="input" required value={f.city} onChange={(e) => set('city', e.target.value)} placeholder="Bengaluru" /></Field>
            <div className="sm:col-span-2"><Field label="Address"><input className="input" value={f.address} onChange={(e) => set('address', e.target.value)} placeholder="Main Road, Jayanagar" /></Field></div>
            <Field label="Business phone"><input className="input" required inputMode="numeric" value={f.phone} onChange={(e) => set('phone', e.target.value)} placeholder="98765 43210" /></Field>
            <Field label="Number of tables"><input className="input" type="number" min={1} max={60} value={f.tables} onChange={(e) => set('tables', Number(e.target.value))} /></Field>
            <label className="sm:col-span-2 flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={f.sampleMenu} onChange={(e) => set('sampleMenu', e.target.checked)} /> Start with a sample menu (you can edit it)
            </label>
          </fieldset>
          <fieldset className="grid sm:grid-cols-2 gap-3">
            <legend className="font-black mb-2">Owner login</legend>
            <Field label="Your name"><input className="input" required value={f.ownerName} onChange={(e) => set('ownerName', e.target.value)} /></Field>
            <Field label="Email"><input className="input" type="email" autoComplete="email" required value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
            <Field label="Password (min 8)"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={f.password} onChange={(e) => set('password', e.target.value)} /></Field>
            <Field label="Confirm password"><input className="input" type="password" autoComplete="new-password" required value={f.confirm} onChange={(e) => set('confirm', e.target.value)} /></Field>
          </fieldset>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" required checked={f.agree} onChange={(e) => set('agree', e.target.checked)} className="mt-1" />
            <span>I confirm I own or manage this business and I'm authorised to register it on AirQR.</span>
          </label>
          <button disabled={busy} className="btn-primary w-full py-3.5 text-base">{busy ? 'Creating account…' : 'Create restaurant account'}</button>
        </form>
        <p className="text-center text-sm mt-4">Already registered? <Link to="/login" className="font-black text-brand">Log in</Link></p>
      </div>
    </div>
  );
}
