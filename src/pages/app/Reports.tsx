import { useMemo, useState } from 'react';
import { PageTitle, Stat } from '../../components/ui';
import { DAY, ago, inr, startOfDay } from '../../lib/format';
import { useApp } from './ctx';

const RANGES = { Today: 1, '7 days': 7, '30 days': 30, '90 days': 90 } as const;

export default function Reports() {
  const { data, restaurant: r } = useApp();
  const [range, setRange] = useState<keyof typeof RANGES>('7 days');

  const s = useMemo(() => {
    const days = RANGES[range];
    const from = startOfDay() - (days - 1) * DAY;
    const ps = data.payments.filter((p) => p.createdAt >= from);
    const sales = ps.reduce((a, p) => a + p.total, 0);
    const gst = ps.reduce((a, p) => a + p.gst, 0);
    const tips = ps.reduce((a, p) => a + p.tip, 0);
    const discount = ps.reduce((a, p) => a + p.discount, 0);
    const modes = (['UPI', 'Cash', 'Card'] as const).map((m) => ({ m, v: ps.filter((p) => p.mode === m).reduce((a, p) => a + p.total, 0) }));
    const dish = new Map<string, { qty: number; rev: number }>();
    ps.forEach((p) => p.lines.forEach((l) => { const x = dish.get(l.name) ?? { qty: 0, rev: 0 }; x.qty += l.qty; x.rev += l.qty * l.price; dish.set(l.name, x); }));
    const dishes = [...dish.entries()].sort((a, b) => b[1].rev - a[1].rev);
    const staff = new Map<string, { bills: number; sales: number; tips: number }>();
    ps.forEach((p) => { const x = staff.get(p.staffName) ?? { bills: 0, sales: 0, tips: 0 }; x.bills++; x.sales += p.total; x.tips += p.tip; staff.set(p.staffName, x); });
    const daily = Array.from({ length: Math.min(days, 30) }, (_, i) => {
      const d0 = startOfDay() - (Math.min(days, 30) - 1 - i) * DAY;
      const v = data.payments.filter((p) => p.createdAt >= d0 && p.createdAt < d0 + DAY).reduce((a, p) => a + p.total, 0);
      return { label: new Date(d0).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), v };
    });
    const repeat = ps.filter((p) => p.guestId).length;
    const fb = data.feedback.filter((f) => f.createdAt >= from);
    return { ps, sales, gst, tips, discount, modes, dishes, staff: [...staff.entries()].sort((a, b) => b[1].sales - a[1].sales), daily, repeat, fb };
  }, [data, range]);

  const max = Math.max(1, ...s.daily.map((d) => d.v));
  const exportCsv = () => {
    const rows = [['Bill', 'Date', 'Table', 'Guest', 'Items', 'Subtotal', 'GST', 'Discount', 'Tip', 'Total', 'Mode', 'Staff']];
    s.ps.forEach((p) => rows.push([String(p.billNo), new Date(p.createdAt).toLocaleString('en-IN'), String(p.tableNumber), p.guestName, p.lines.map((l) => `${l.qty}x ${l.name}`).join('; '), String(p.subtotal), String(p.gst), String(p.discount), String(p.tip), String(p.total), p.mode, p.staffName]));
    const csv = rows.map((x) => x.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${r.slug}-sales-${range.replace(' ', '')}.csv`;
    a.click();
  };

  return (
    <div>
      <PageTitle title="Reports" actions={<>
        {Object.keys(RANGES).map((k) => (
          <button key={k} onClick={() => setRange(k as keyof typeof RANGES)} className={`px-3 py-2 rounded-full text-xs font-black border ${range === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white'}`}>{k}</button>
        ))}
        <button className="btn-ghost py-2" onClick={exportCsv}>⬇ CSV</button>
      </>} />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Stat label="💰 Sales" value={inr(s.sales)} />
        <Stat label="🧾 Bills" value={s.ps.length} sub={s.ps.length ? `Avg ${inr(s.sales / s.ps.length)}` : ''} />
        <Stat label="🧮 GST collected" value={inr(s.gst)} />
        <Stat label="❤️ Tips" value={inr(s.tips)} />
        <Stat label="⭐ Points discounts" value={inr(s.discount)} sub={`${s.repeat} bills by CRM guests`} />
      </div>

      <div className="card p-5 mt-4">
        <h3 className="font-black">Daily sales</h3>
        <div className="flex items-end gap-1 h-48 mt-4">
          {s.daily.map((d) => (
            <div key={d.label} className="flex-1 flex flex-col items-center justify-end h-full min-w-0" title={`${d.label}: ${inr(d.v)}`}>
              <div className="w-full bg-brand rounded-t-lg" style={{ height: `${(d.v / max) * 100}%`, minHeight: d.v ? 4 : 0 }} />
              {s.daily.length <= 14 && <span className="text-[10px] text-slate-500 mt-1 truncate w-full text-center">{d.label}</span>}
            </div>
          ))}
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mt-4">
        <div className="card p-5">
          <h3 className="font-black">📊 Payment modes</h3>
          <div className="mt-3 space-y-3 text-sm">
            {s.modes.map(({ m, v }) => {
              const pct = s.sales ? Math.round((v / s.sales) * 100) : 0;
              return (
                <div key={m}>
                  <div className="flex justify-between"><span>{m} ({pct}%)</span><b>{inr(v)}</b></div>
                  <div className="h-3 bg-slate-100 rounded-full overflow-hidden mt-1"><div className="h-full bg-brand" style={{ width: `${pct}%` }} /></div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="card p-5">
          <h3 className="font-black">🏆 Top dishes</h3>
          <div className="space-y-2 mt-3 text-sm">
            {s.dishes.slice(0, 8).map(([n, x], i) => (
              <div key={n} className="flex justify-between"><span>{i + 1}. {n} <span className="text-slate-400">× {x.qty}</span></span><b>{inr(x.rev)}</b></div>
            ))}
            {!s.dishes.length && <p className="text-slate-500">No sales in this period.</p>}
          </div>
        </div>
        <div className="card p-5">
          <h3 className="font-black">🧑‍🍳 Staff performance</h3>
          <div className="space-y-2 mt-3">
            {s.staff.map(([n, x]) => (
              <div key={n} className="flex justify-between border rounded-2xl p-3 text-sm gap-2">
                <b>{n}</b><span className="text-slate-500">{x.bills} bills • {inr(x.sales)} • {inr(x.tips)} tips</span>
              </div>
            ))}
            {!s.staff.length && <p className="text-sm text-slate-500">No bills in this period.</p>}
          </div>
        </div>
      </div>

      <div className="card p-5 mt-4">
        <h3 className="font-black">⭐ Guest feedback {s.fb.length > 0 && <span className="text-slate-500 text-sm">avg {(s.fb.reduce((a, f) => a + f.rating, 0) / s.fb.length).toFixed(1)}★ from {s.fb.length}</span>}</h3>
        <div className="space-y-2 mt-3">
          {s.fb.map((f) => (
            <div key={f.id} className="text-sm border-b pb-2"><b className="text-amber-500">{'★'.repeat(f.rating)}</b> {f.guestName} • Table {f.tableNumber} • <span className="text-slate-400">{ago(f.createdAt)}</span>{f.comment && <p className="text-slate-600">“{f.comment}”</p>}</div>
          ))}
          {!s.fb.length && <p className="text-sm text-slate-500">No ratings in this period. Guests rate after paying from their phone.</p>}
        </div>
      </div>
    </div>
  );
}
