import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Field, PageTitle, useAction } from '../../components/ui';
import { slugify } from '../../lib/format';
import { useSession } from '../../lib/session';
import type { Restaurant, RestaurantData } from '../../lib/types';
import { AUTH_MODE, changePassword, logout } from '../../services/auth';
import { db } from '../../services/db';
import { useApp } from './ctx';

export default function Settings() {
  const { restaurant, user, data } = useApp();
  const { refresh } = useSession();
  const run = useAction();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [r, setR] = useState<Restaurant>(restaurant);
  const [pw, setPw] = useState({ current: '', next: '' });
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => setR(restaurant), [restaurant]);
  const set = <K extends keyof Restaurant>(k: K, v: Restaurant[K]) => setR((s) => ({ ...s, [k]: v }));
  const setL = <K extends keyof Restaurant['loyalty']>(k: K, v: Restaurant['loyalty'][K]) => setR((s) => ({ ...s, loyalty: { ...s.loyalty, [k]: v } }));

  const save = () => run(async () => {
    if (!r.name.trim()) throw new Error('Name is required');
    const slug = slugify(r.slug);
    if (!slug) throw new Error('Link name is required');
    if (r.upiId && !/^[\w.-]+@[\w.-]+$/.test(r.upiId)) throw new Error('UPI ID looks wrong (e.g. name@okaxis)');
    if (r.gstPercent < 0 || r.gstPercent > 28) throw new Error('GST must be between 0 and 28%');
    if (r.loyalty.redeemPoints <= 0 || r.loyalty.redeemValue <= 0) throw new Error('Redemption values must be above 0');
    await db.saveRestaurant({ ...r, slug });
  }, 'Settings saved ✓');

  const exportJson = async () => {
    const blob = new Blob([JSON.stringify({ restaurant, data: await db.getData(restaurant.id), exportedAt: new Date().toISOString() }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${restaurant.slug}-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  const importJson = (f: File) => run(async () => {
    const parsed = JSON.parse(await f.text()) as { data?: RestaurantData };
    if (!parsed.data?.tables || !parsed.data?.menu) throw new Error('This is not an AirQR backup file');
    if (!confirm('Replace ALL current data (tables, menu, guests, bills) with this backup?')) return;
    await db.setData(restaurant.id, parsed.data);
  }, 'Backup restored ✓');

  return (
    <div className="max-w-3xl">
      <PageTitle title="Settings" />
      {params.get('welcome') && (
        <div className="bg-green-50 border border-green-200 rounded-3xl p-4 mb-4 text-sm">
          <p className="font-black">🎉 Welcome to AirQR, {user.name}!</p>
          <p>Next steps: add your UPI ID below → review your <a className="font-black text-brand" href="/app/menu">menu</a> → print your <a className="font-black text-brand" href="/app/tables">table QRs</a> → add <a className="font-black text-brand" href="/app/staff">staff logins</a>.</p>
        </div>
      )}
      <div className="card p-5 space-y-3">
        <h2 className="font-black text-lg">Restaurant profile</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Name"><input className="input" value={r.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Tagline"><input className="input" value={r.tagline} onChange={(e) => set('tagline', e.target.value)} placeholder="Har regular yaad rahe" /></Field>
          <Field label="Address"><input className="input" value={r.address} onChange={(e) => set('address', e.target.value)} /></Field>
          <Field label="City"><input className="input" value={r.city} onChange={(e) => set('city', e.target.value)} /></Field>
          <Field label="Phone"><input className="input" value={r.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="GSTIN"><input className="input" value={r.gstin} onChange={(e) => set('gstin', e.target.value.toUpperCase())} /></Field>
          <div className="sm:col-span-2">
            <Field label="Guest link name"><input className="input" value={r.slug} onChange={(e) => set('slug', e.target.value)} /></Field>
            <p className="text-xs text-slate-500 mt-1">Each table QR contains a unique private token. Print codes from Tables → Print QR codes. Changing this restaurant link invalidates every printed QR, so reprint all table codes after changing it.</p>
          </div>
        </div>
        <h2 className="font-black text-lg pt-3">Billing & payments</h2>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="UPI ID"><input className="input" value={r.upiId} onChange={(e) => set('upiId', e.target.value.trim())} placeholder="yourname@okaxis" /></Field>
          <Field label="UPI payee name"><input className="input" value={r.upiName} onChange={(e) => set('upiName', e.target.value)} /></Field>
          <Field label="GST %"><input className="input" type="number" min={0} max={28} value={r.gstPercent} onChange={(e) => set('gstPercent', Number(e.target.value))} /></Field>
          <div className="sm:col-span-3"><Field label="Google review link (shown to happy guests)"><input className="input" value={r.googleReviewUrl} onChange={(e) => set('googleReviewUrl', e.target.value)} placeholder="https://g.page/r/…/review" /></Field></div>
        </div>
        <h2 id="loyalty" className="font-black text-lg pt-3">Loyalty rules</h2>
        <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={r.loyalty.enabled} onChange={(e) => setL('enabled', e.target.checked)} /> Loyalty points enabled</label>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Points per ₹1"><input className="input" type="number" step={0.5} min={0} value={r.loyalty.pointsPerRupee} onChange={(e) => setL('pointsPerRupee', Number(e.target.value))} /></Field>
          <Field label="Redeem every (pts)"><input className="input" type="number" min={1} value={r.loyalty.redeemPoints} onChange={(e) => setL('redeemPoints', Number(e.target.value))} /></Field>
          <Field label="…for ₹ off"><input className="input" type="number" min={1} value={r.loyalty.redeemValue} onChange={(e) => setL('redeemValue', Number(e.target.value))} /></Field>
          <Field label="Max % of bill"><input className="input" type="number" min={0} max={100} value={r.loyalty.maxRedeemPercent} onChange={(e) => setL('maxRedeemPercent', Number(e.target.value))} /></Field>
          <Field label="Birthday bonus (pts)"><input className="input" type="number" min={0} value={r.loyalty.birthdayBonus} onChange={(e) => setL('birthdayBonus', Number(e.target.value))} /></Field>
          <Field label="Lapsed after (days)"><input className="input" type="number" min={1} value={r.loyalty.lapsedAfterDays} onChange={(e) => setL('lapsedAfterDays', Number(e.target.value))} /></Field>
        </div>
        <button className="btn-primary w-full sm:w-auto mt-2" onClick={save}>Save settings</button>
      </div>

      <div className="card p-5 mt-4 space-y-3">
        <h2 className="font-black text-lg">Your password</h2>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Current"><input className="input" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New (min 8)"><input className="input" type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
        </div>
        <button className="btn-dark" onClick={() => run(() => changePassword(user.id, pw.current, pw.next), 'Password changed ✓').then(() => setPw({ current: '', next: '' }))}>Change password</button>
      </div>

      <div className="card p-5 mt-4 space-y-3">
        <h2 className="font-black text-lg">Data</h2>
        <p className="text-sm text-slate-500">{AUTH_MODE === 'firebase'
          ? `Data is stored in the cloud (Firebase) and synced live across devices. ${data.guests.length} guests, ${data.payments.length} recent bills. Download a backup any time.`
          : `Data is currently stored in this browser (${data.guests.length} guests, ${data.payments.length} bills). Download a backup regularly until cloud sync (Firebase) is switched on.`}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" onClick={exportJson}>⬇ Download backup</button>
          <button className="btn-ghost" onClick={() => file.current?.click()}>⬆ Restore backup</button>
          <input ref={file} type="file" accept="application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = ''; }} />
        </div>
        <div className="border-t pt-3">
          <button className="btn bg-red-50 text-red-600" onClick={async () => {
            if (prompt(`This permanently deletes ${restaurant.name}, all staff logins and data. Type DELETE to confirm.`) !== 'DELETE') return;
            await run(() => db.deleteRestaurant(restaurant.id));
            await logout(); await refresh(); nav('/');
          }}>Delete restaurant account</button>
        </div>
      </div>
    </div>
  );
}
