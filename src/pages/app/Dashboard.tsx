import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import TableModal from '../../components/TableModal';
import { PageTitle, STATUS, Stat } from '../../components/ui';
import { ago, billTotals, daysSince, inr, startOfDay, waLink } from '../../lib/format';
import type { Table } from '../../lib/types';
import { useApp } from './ctx';

export default function Dashboard() {
  const ctx = useApp();
  const { data, restaurant: r, mutate } = ctx;
  const [open, setOpen] = useState<Table | null>(null);

  const s = useMemo(() => {
    const t0 = startOfDay();
    const today = data.payments.filter((p) => p.createdAt >= t0);
    const sales = today.reduce((a, p) => a + p.total, 0);
    const dish = new Map<string, number>();
    today.forEach((p) => p.lines.forEach((l) => dish.set(l.name, (dish.get(l.name) ?? 0) + l.qty)));
    const top = [...dish.entries()].sort((a, b) => b[1] - a[1])[0];
    const lapsed = data.guests.filter((g) => g.visits > 0 && daysSince(g.lastVisitAt) >= r.loyalty.lapsedAfterDays)
      .sort((a, b) => a.lastVisitAt - b.lastVisitAt);
    const pointsToday = data.pointsTx.filter((p) => p.createdAt >= t0 && p.delta > 0).reduce((a, p) => a + p.delta, 0);
    const busy = data.tables.filter((t) => t.status !== 'free' && t.status !== 'cleaning');
    const running = busy.reduce((a, t) => a + billTotals(t.lines, r.gstPercent).total, 0);
    return { today, sales, top, lapsed, pointsToday, busy, running };
  }, [data, r]);

  return (
    <div>
      <PageTitle title="Dashboard" accent="Live" sub="Aaj ka dhanda, ek nazar mein." />
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <Stat label="💰 Today's sales" value={inr(s.sales)} sub={`+ ${inr(s.running)} running`} />
        <Stat label="🧾 Bills today" value={s.today.length} sub={s.today.length ? `Avg ${inr(s.sales / s.today.length)}` : '—'} />
        <Stat label="🪑 Tables busy" value={`${s.busy.length}/${data.tables.length}`} />
        <Stat label="👥 Guests in CRM" value={data.guests.length} />
        <Stat label="😴 Lapsed guests" value={s.lapsed.length} sub={`${r.loyalty.lapsedAfterDays}+ days away`} />
        <Stat label="⭐ Points issued" value={s.pointsToday.toLocaleString('en-IN')} sub="today" />
      </div>

      <h2 className="font-black text-lg mt-6 mb-2">Live tables</h2>
      <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
        {data.tables.map((t) => (
          <button key={t.id} onClick={() => setOpen(t)} className="min-w-[150px] text-left card p-4 hover:border-brand">
            <span className="w-3 h-3 rounded-full inline-block" style={{ background: STATUS[t.status].dot }} />
            <p className="font-black mt-1">Table {t.number}</p>
            <p className="text-xs text-slate-500 truncate">{STATUS[t.status].label}{t.guestName ? ` • ${t.guestName}` : ''}</p>
            <p className="font-black">{inr(billTotals(t.lines, r.gstPercent).total)}</p>
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mt-4">
        <div className="card p-5 lg:col-span-1">
          <div className="flex justify-between items-center">
            <h3 className="font-black">😴 Lapsed — win them back</h3>
            <Link to="/app/campaigns" className="text-xs font-black text-brand">Campaign →</Link>
          </div>
          <div className="space-y-2 mt-3">
            {s.lapsed.slice(0, 6).map((g) => (
              <div key={g.id} className="flex justify-between items-center gap-2 border rounded-2xl p-3">
                <div className="min-w-0">
                  <p className="font-black text-sm truncate">{g.name}</p>
                  <p className="text-xs text-slate-500">{daysSince(g.lastVisitAt)} days away • {g.visits} visits</p>
                </div>
                <a target="_blank" rel="noreferrer" className="btn-green py-2 px-3 text-xs shrink-0"
                  href={waLink(g.phone, `Namaste ${g.name}, bahut din ho gaye! Aapka favourite ${g.favourite || 'khana'} wait kar raha hai. Is hafte aaiye — ${r.name}`)}>WhatsApp</a>
              </div>
            ))}
            {!s.lapsed.length && <p className="text-sm text-slate-500">No lapsed guests. 🎉</p>}
          </div>
        </div>

        <div className="space-y-4">
          <div className="bg-slate-900 text-white rounded-[28px] p-5">
            <p className="text-xs font-black text-orange-300">TODAY'S TOP DISH</p>
            <p className="font-display text-3xl font-black mt-1">{s.top ? s.top[0] : '—'}</p>
            <p className="text-slate-300 text-sm">{s.top ? `${s.top[1]} sold today` : 'No sales yet today'}</p>
          </div>
          <div className="card p-5">
            <h3 className="font-black">🛎️ Waiter calls</h3>
            <div className="space-y-2 mt-2">
              {data.waiterCalls.map((c) => (
                <div key={c.id} className="flex justify-between items-center gap-2 bg-amber-50 rounded-2xl p-3 text-sm">
                  <span><b>Table {c.tableNumber}</b> — {c.message} <span className="text-slate-400">{ago(c.createdAt)}</span></span>
                  <button className="btn-dark py-1.5 px-3 text-xs" onClick={() => mutate((d) => { d.waiterCalls = d.waiterCalls.filter((x) => x.id !== c.id); })}>Done</button>
                </div>
              ))}
              {!data.waiterCalls.length && <p className="text-sm text-slate-500">All calm.</p>}
            </div>
          </div>
        </div>

        <div className="card p-5">
          <h3 className="font-black">Recent payments</h3>
          <div className="space-y-2 mt-2">
            {data.payments.slice(0, 8).map((p) => (
              <div key={p.id} className="flex justify-between text-sm gap-2">
                <span className="truncate">#{p.billNo} {p.guestName} • T{p.tableNumber} • {p.mode} <span className="text-slate-400">{ago(p.createdAt)}</span></span>
                <b>{inr(p.total)}</b>
              </div>
            ))}
            {!data.payments.length && <p className="text-sm text-slate-500">No payments yet.</p>}
          </div>
        </div>
      </div>
      <TableModal table={open} ctx={ctx} onClose={() => setOpen(null)} />
    </div>
  );
}
