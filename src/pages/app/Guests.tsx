import { useMemo, useState } from 'react';
import { Empty, Field, Modal, PageTitle, useAction } from '../../components/ui';
import { dateTime, daysSince, inr, ago, waLink } from '../../lib/format';
import type { Guest } from '../../lib/types';
import { adjustPoints, findOrCreateGuest, tierOf } from '../../services/ops';
import { useApp } from './ctx';

const FILTERS = ['All', 'VIP', 'Regular', 'New', 'Lapsed', 'Birthday'] as const;

export const isBirthdayWeek = (g: Guest) => {
  if (!g.birthday) return false;
  const [m, d] = g.birthday.split('-').map(Number);
  const now = new Date();
  for (let i = 0; i < 7; i++) {
    const x = new Date(now.getTime() + i * 86400000);
    if (x.getMonth() + 1 === m && x.getDate() === d) return true;
  }
  return false;
};

export default function Guests() {
  const { data, restaurant: r, mutate, can } = useApp();
  const run = useAction();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [nf, setNf] = useState({ name: '', phone: '', birthday: '', note: '' });

  const list = useMemo(() => data.guests.filter((g) => {
    const s = q.toLowerCase();
    if (s && !g.name.toLowerCase().includes(s) && !g.phone.includes(s)) return false;
    if (filter === 'All') return true;
    if (filter === 'Lapsed') return g.visits > 0 && daysSince(g.lastVisitAt) >= r.loyalty.lapsedAfterDays;
    if (filter === 'Birthday') return isBirthdayWeek(g);
    return tierOf(g) === filter;
  }).sort((a, b) => b.lastVisitAt - a.lastVisitAt), [data.guests, q, filter, r]);

  const g = openId ? data.guests.find((x) => x.id === openId) : undefined;
  const [edit, setEdit] = useState<Partial<Guest>>({});
  const openGuest = (x: Guest) => { setOpenId(x.id); setEdit({ name: x.name, note: x.note, birthday: x.birthday, tags: x.tags }); };

  const exportCsv = () => {
    const rows = [['Name', 'Phone', 'Visits', 'Points', 'Spend', 'Last visit', 'Favourite', 'Birthday', 'Note']];
    data.guests.forEach((x) => rows.push([x.name, x.phone, String(x.visits), String(x.points), String(x.spend), new Date(x.lastVisitAt).toISOString().slice(0, 10), x.favourite, x.birthday, x.note]));
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${r.slug}-guests.csv`;
    a.click();
  };

  return (
    <div>
      <PageTitle title="Guests" accent="CRM" sub={`${data.guests.length} guests remembered`}
        actions={<>
          {can('owner', 'manager') && <button className="btn-ghost" onClick={exportCsv}>⬇ Export CSV</button>}
          <button className="btn-primary" onClick={() => setAdding(true)}>+ New guest</button>
        </>} />
      <div className="flex flex-wrap gap-2">
        <input className="input flex-1 min-w-[200px]" placeholder="Search name / phone…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex gap-1 flex-wrap">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`px-3 py-2 rounded-full text-xs font-black border ${filter === f ? 'bg-brand text-white border-brand' : 'bg-white'}`}>{f}</button>
          ))}
        </div>
      </div>
      {!list.length ? <div className="mt-4"><Empty icon="👥" title="No guests found" sub="Guests are added when they scan a table QR, or when staff link them to a table." /></div> : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
          {list.map((x) => {
            const tier = tierOf(x);
            const lapsed = x.visits > 0 && daysSince(x.lastVisitAt) >= r.loyalty.lapsedAfterDays;
            return (
              <button key={x.id} onClick={() => openGuest(x)} className="text-left card p-4 hover:border-brand">
                <div className="flex justify-between gap-2">
                  <p className="font-black truncate">{x.name} {isBirthdayWeek(x) && '🎂'}</p>
                  <span className={`chip ${tier === 'VIP' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100'}`}>{tier}</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">{x.visits} visits • {x.visits ? ago(x.lastVisitAt) : 'not visited yet'} {lapsed && <b className="text-red-500">• lapsed</b>}</p>
                <p className="text-sm mt-1">⭐ {x.points} pts{x.favourite ? ` • Fav: ${x.favourite}` : ''}</p>
                <p className="font-black">{inr(x.spend)} lifetime</p>
              </button>
            );
          })}
        </div>
      )}

      <Modal open={adding} onClose={() => setAdding(false)} title="New guest">
        <div className="space-y-3">
          <Field label="Name"><input className="input" value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} /></Field>
          <Field label="Mobile"><input className="input" inputMode="numeric" value={nf.phone} onChange={(e) => setNf({ ...nf, phone: e.target.value })} /></Field>
          <Field label="Birthday (optional)"><input className="input" type="date" onChange={(e) => setNf({ ...nf, birthday: e.target.value.slice(5) })} /></Field>
          <Field label="Note"><input className="input" value={nf.note} onChange={(e) => setNf({ ...nf, note: e.target.value })} placeholder="Corner table, kam mirchi…" /></Field>
          <button className="btn-primary w-full" onClick={async () => {
            const ok = await run(() => mutate((d) => {
              const before = d.guests.length;
              const x = findOrCreateGuest(d, nf.name, nf.phone);
              if (d.guests.length === before) throw new Error(`${x.name} already exists with this number`);
              x.birthday = nf.birthday; x.note = nf.note; x.visits = 0;
              return x;
            }), 'Guest saved ✓');
            if (ok) { setAdding(false); setNf({ name: '', phone: '', birthday: '', note: '' }); }
          }}>Save guest</button>
        </div>
      </Modal>

      <Modal open={!!g} onClose={() => setOpenId(null)} wide title={g ? <span>{g.name} <span className="text-sm text-slate-500 font-semibold">{g.phone} • {tierOf(g)}</span></span> : ''}>
        {g && (
          <div>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[[g.visits, 'Visits'], [g.points, 'Points'], [inr(g.spend), 'Spend'], [g.visits ? inr(g.spend / g.visits) : '—', 'Avg bill']].map(([v, l]) => (
                <div key={String(l)} className="bg-orange-50 rounded-2xl p-3"><p className="font-black">{v}</p><p className="text-xs text-slate-500">{l}</p></div>
              ))}
            </div>
            <div className="grid sm:grid-cols-2 gap-3 mt-4">
              <Field label="Name"><input className="input" value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Birthday"><input className="input" placeholder="MM-DD" value={edit.birthday ?? ''} onChange={(e) => setEdit({ ...edit, birthday: e.target.value })} /></Field>
              <div className="sm:col-span-2"><Field label="Notes"><textarea className="input rounded-2xl" rows={2} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field></div>
            </div>
            <button className="btn-dark mt-2" onClick={() => {
              if (edit.birthday && !/^\d{2}-\d{2}$/.test(edit.birthday)) return run(async () => { throw new Error('Birthday must be MM-DD, e.g. 08-21'); });
              run(() => mutate((d) => { const x = d.guests.find((y) => y.id === g.id)!; x.name = edit.name?.trim() || x.name; x.note = edit.note ?? ''; x.birthday = edit.birthday ?? ''; }), 'Guest updated ✓');
            }}>Save changes</button>

            <p className="font-black mt-5 text-sm">Visit history</p>
            <div className="space-y-1 text-sm text-slate-600 max-h-40 overflow-y-auto">
              {data.payments.filter((p) => p.guestId === g.id).slice(0, 15).map((p) => (
                <p key={p.id}>• {dateTime(p.createdAt)} — {p.lines.map((l) => `${l.qty}× ${l.name}`).join(', ')} — <b>{inr(p.total)}</b></p>
              ))}
              {!data.payments.some((p) => p.guestId === g.id) && <p className="text-slate-400">Last visit {ago(g.lastVisitAt)}{g.favourite ? ` — ${g.favourite}` : ''}</p>}
            </div>
            <p className="font-black mt-4 text-sm">Points</p>
            <div className="space-y-1 text-sm max-h-32 overflow-y-auto">
              {data.pointsTx.filter((p) => p.guestId === g.id).slice(0, 15).map((p) => (
                <p key={p.id}><b className={p.delta > 0 ? 'text-green-600' : 'text-red-500'}>{p.delta > 0 ? '+' : ''}{p.delta}</b> • {p.label} • <span className="text-slate-400">{ago(p.createdAt)}</span></p>
              ))}
              {!data.pointsTx.some((p) => p.guestId === g.id) && <p className="text-slate-400">No point transactions yet.</p>}
            </div>
            <div className="grid grid-cols-2 gap-2 mt-4">
              <a className="btn-green py-3" target="_blank" rel="noreferrer" href={waLink(g.phone, `Namaste ${g.name}! — ${r.name}`)}>Send WhatsApp</a>
              <a className="btn-ghost py-3" href={`tel:+91${g.phone}`}>📞 Call</a>
              {can('owner', 'manager') && r.loyalty.birthdayBonus > 0 && (
                <button className="btn-primary py-3" onClick={() => run(() => mutate((d) => adjustPoints(d, g.id, r.loyalty.birthdayBonus, '🎂 Birthday bonus')), `+${r.loyalty.birthdayBonus} pts to ${g.name} 🎂`)}>🎂 Birthday +{r.loyalty.birthdayBonus}</button>
              )}
              {can('owner') && (
                <button className="btn bg-red-50 text-red-600 py-3" onClick={() => {
                  if (!confirm(`Delete ${g.name} and their points? This cannot be undone.`)) return;
                  run(() => mutate((d) => { d.guests = d.guests.filter((x) => x.id !== g.id); d.tables.forEach((t) => { if (t.guestId === g.id) t.guestId = undefined; }); }), 'Guest deleted');
                  setOpenId(null);
                }}>Delete guest</button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
