import { useMemo, useState } from 'react';
import { billTotals, inr, normalizePhone, time, waLink } from '../lib/format';
import type { PaymentMode, Table } from '../lib/types';
import type { AppCtx } from '../pages/app/ctx';
import {
  addToTable, adjustLine, computeBill, findOrCreateGuest, seatGuest, setTableStatus, settleTable,
} from '../services/ops';
import { Modal, QR, StatusChip, VegDot, useAction, useToast } from './ui';

export const tableUrl = (slug: string, n: number, qrToken: string) => `${window.location.origin}/r/${slug}/t/${n}?k=${encodeURIComponent(qrToken)}`;

export default function TableModal({ table, ctx, onClose }: { table: Table | null; ctx: AppCtx; onClose: () => void }) {
  const run = useAction();
  const toast = useToast();
  const { restaurant: r, data, mutate, user } = ctx;
  const t = table ? data.tables.find((x) => x.id === table.id) ?? null : null;
  const [tab, setTab] = useState<'bill' | 'add' | 'pay' | 'qr'>('bill');
  const [q, setQ] = useState('');
  const [guestQ, setGuestQ] = useState('');
  const [newName, setNewName] = useState('');
  const [mode, setMode] = useState<PaymentMode>('UPI');
  const [pts, setPts] = useState(0);
  const [tip, setTip] = useState(0);
  const [note, setNote] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});

  const guest = t?.guestId ? data.guests.find((g) => g.id === t.guestId) : undefined;
  const bill = t ? computeBill(t, r, guest, pts, tip) : null;
  const items = useMemo(() => data.menu.filter((m) => m.inStock && m.name.toLowerCase().includes(q.toLowerCase())), [data.menu, q]);
  const guestMatches = useMemo(() => {
    const s = guestQ.trim().toLowerCase();
    if (s.length < 2) return [];
    return data.guests.filter((g) => g.name.toLowerCase().includes(s) || g.phone.includes(s)).slice(0, 5);
  }, [data.guests, guestQ]);

  if (!t || !bill) return null;
  const n = t.number;
  const close = () => { setTab('bill'); setCart({}); setPts(0); setTip(0); onClose(); };
  const cartLines = Object.entries(cart).filter(([, q]) => q > 0).map(([id, qty]) => {
    const m = data.menu.find((x) => x.id === id)!;
    return { itemId: id, name: m.name, price: m.price, qty };
  });

  const sendKot = async () => {
    const k = await run(() => mutate((d) => addToTable(d, n, cartLines, 'staff', note)));
    if (k) { setCart({}); setNote(''); setTab('bill'); toast(`KOT #${k.kotNo} sent to kitchen 👨‍🍳`); }
  };
  const settle = async () => {
    const p = await run(() => mutate((d) => settleTable(d, r, n, { mode, pointsRedeemed: bill.pointsRedeemed, tip: bill.tip, staffName: user.name })));
    if (p) { toast(`Bill #${p.billNo} paid • ${inr(p.total)} ${p.pointsEarned ? `• +${p.pointsEarned} pts` : ''}`); close(); }
  };
  const billText = () => {
    const { sub, gst, total } = billTotals(t.lines, r.gstPercent);
    return [`${r.name} — Table ${n}`, ...t.lines.map((l) => `${l.qty}× ${l.name}  ${inr(l.price * l.qty)}`),
      `Subtotal ${inr(sub)}`, `GST ${r.gstPercent}% ${inr(gst)}`, `Total ${inr(total)}`,
      `Pay here: ${tableUrl(r.slug, n, t.qrToken)}`].join('\n');
  };

  return (
    <Modal open onClose={close} wide title={
      <div className="flex flex-wrap items-center gap-2">Table {n} <StatusChip status={t.status} />
        <span className="text-sm font-semibold text-slate-500">{t.guestName || 'No guest'}{t.openedAt ? ` • since ${time(t.openedAt)}` : ''}</span>
      </div>
    }>
      <div className="flex gap-1 bg-slate-100 p-1 rounded-full mb-4 text-xs font-black">
        {(['bill', 'add', 'pay', 'qr'] as const).map((x) => (
          <button key={x} onClick={() => setTab(x)} className={`flex-1 py-2 rounded-full ${tab === x ? 'bg-white shadow' : ''}`}>
            {x === 'bill' ? '🧾 Bill' : x === 'add' ? '➕ Add items' : x === 'pay' ? '💳 Settle' : '▦ QR'}
          </button>
        ))}
      </div>

      {t.status === 'payment_pending' && t.pendingPayment && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3 mb-3 text-sm">
          <p className="font-black">Guest says they paid {inr(t.pendingPayment.amount)} via {t.pendingPayment.mode}</p>
          <p className="text-slate-600">Check your UPI app for the credit, then confirm.</p>
          <div className="flex gap-2 mt-2">
            <button className="btn-green" onClick={async () => {
              const pp = t.pendingPayment!;
              const p = await run(() => mutate((d) => settleTable(d, r, n, { mode: pp.mode, pointsRedeemed: pp.pointsRedeemed, tip: pp.tip, staffName: user.name })));
              if (p) { toast(`Payment confirmed • Bill #${p.billNo}`); close(); }
            }}>✓ Received — close bill</button>
            <button className="btn-ghost" onClick={() => run(() => mutate((d) => { const x = d.tables.find((y) => y.number === n)!; x.status = 'bill_sent'; x.pendingPayment = undefined; }), 'Marked as not received')}>Not received</button>
          </div>
        </div>
      )}

      {tab === 'bill' && (
        <div>
          {!guest && (
            <div className="bg-orange-50 rounded-2xl p-3 mb-3">
              <p className="text-xs font-black">LINK A GUEST (for points & CRM)</p>
              <input className="input mt-2" placeholder="Search name or phone, or type a new phone" value={guestQ} onChange={(e) => setGuestQ(e.target.value)} />
              {guestMatches.map((g) => (
                <button key={g.id} onClick={() => run(() => mutate((d) => seatGuest(d, n, d.guests.find((x) => x.id === g.id))), `${g.name} linked to table ${n}`)}
                  className="w-full text-left mt-1 bg-white rounded-xl px-3 py-2 text-sm font-bold hover:bg-orange-100">{g.name} · {g.phone} · ⭐ {g.points}</button>
              ))}
              {normalizePhone(guestQ).length === 10 && !guestMatches.length && (
                <div className="flex gap-2 mt-2">
                  <input className="input" placeholder="New guest name" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  <button className="btn-primary shrink-0" onClick={() => run(() => mutate((d) => seatGuest(d, n, findOrCreateGuest(d, newName, guestQ))), 'New guest added')}>Add</button>
                </div>
              )}
            </div>
          )}
          {guest && (
            <div className="bg-slate-900 text-white rounded-2xl p-3 mb-3 text-sm">
              <p className="font-black">{guest.name} · ⭐ {guest.points} pts · {guest.visits} visits</p>
              {guest.note && <p className="text-orange-300">📝 {guest.note}</p>}
              {guest.usual.length > 0 && <p className="text-slate-300">Usual: {guest.usual.map((l) => `${l.qty}× ${l.name}`).join(', ')}</p>}
              {guest.usual.length > 0 && (
                <button className="btn bg-white text-slate-900 mt-2 py-1.5 text-xs" onClick={async () => {
                  const usual = guest.usual.filter((l) => data.menu.some((m) => m.id === l.itemId && m.inStock));
                  const k = await run(() => mutate((d) => addToTable(d, n, usual, 'staff', 'Usual order')));
                  if (k) toast(`Usual sent • KOT #${k.kotNo}`);
                }}>↻ Repeat usual</button>
              )}
            </div>
          )}
          {t.lines.length === 0 ? <p className="text-sm text-slate-500 py-4 text-center">No items yet.</p> : (
            <div className="divide-y">
              {t.lines.map((l) => (
                <div key={l.itemId} className="py-2 flex items-center justify-between gap-2 text-sm">
                  <span className="font-bold min-w-0">{l.name} <span className="text-slate-400 font-semibold">· {inr(l.price)}</span></span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button aria-label={`Remove one ${l.name}`} className="w-7 h-7 rounded-full bg-slate-100 font-black" onClick={() => run(() => mutate((d) => adjustLine(d, n, l.itemId, -1)))}>−</button>
                    <b className="w-5 text-center">{l.qty}</b>
                    <button aria-label={`Add one ${l.name}`} className="w-7 h-7 rounded-full bg-brand text-white font-black" onClick={() => run(() => mutate((d) => adjustLine(d, n, l.itemId, 1)))}>+</button>
                    <b className="w-16 text-right">{inr(l.price * l.qty)}</b>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="bg-orange-50 rounded-2xl p-3 mt-3 text-sm space-y-1">
            <div className="flex justify-between"><span>Subtotal</span><span>{inr(bill.sub)}</span></div>
            <div className="flex justify-between"><span>GST {r.gstPercent}%</span><span>{inr(bill.gst)}</span></div>
            <div className="flex justify-between font-black text-lg border-t pt-1"><span>Total</span><span>{inr(bill.total)}</span></div>
          </div>
          <div className="grid grid-cols-2 gap-2 mt-4">
            <button className="btn-primary py-3" disabled={!t.lines.length} onClick={() => run(() => mutate((d) => setTableStatus(d, n, 'bill_sent')), 'Bill sent — guest sees it on their phone 📲')}>Send bill</button>
            <button className="btn-green py-3" disabled={!t.lines.length} onClick={() => setTab('pay')}>Settle / Mark paid</button>
            {guest && t.lines.length > 0 && <a className="btn-ghost py-3" target="_blank" rel="noreferrer" href={waLink(guest.phone, billText())}>WhatsApp bill</a>}
            <button className="btn bg-slate-200 py-3" onClick={() => run(() => mutate((d) => setTableStatus(d, n, 'cleaning')), 'Needs cleaning 🧹')}>Needs cleaning</button>
            <button className="btn-dark py-3" onClick={() => {
              if (t.lines.length && !confirm('This table still has unpaid items. Clear the table anyway?')) return;
              run(() => mutate((d) => setTableStatus(d, n, 'free')), `Table ${n} is free ✓`);
            }}>Mark free</button>
          </div>
        </div>
      )}

      {tab === 'add' && (
        <div>
          <input className="input" placeholder="Search menu…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <div className="max-h-72 overflow-y-auto mt-2 divide-y">
            {items.map((m) => (
              <div key={m.id} className="py-2 flex items-center justify-between gap-2 text-sm">
                <span className="font-bold"><VegDot veg={m.veg} /> {m.name} <span className="text-slate-400">{inr(m.price)}</span></span>
                <div className="flex items-center gap-2">
                  {(cart[m.id] ?? 0) > 0 && <button className="w-7 h-7 rounded-full bg-slate-100 font-black" onClick={() => setCart((c) => ({ ...c, [m.id]: (c[m.id] ?? 0) - 1 }))}>−</button>}
                  {(cart[m.id] ?? 0) > 0 && <b>{cart[m.id]}</b>}
                  <button className="w-7 h-7 rounded-full bg-brand text-white font-black" aria-label={`Add ${m.name}`} onClick={() => setCart((c) => ({ ...c, [m.id]: (c[m.id] ?? 0) + 1 }))}>+</button>
                </div>
              </div>
            ))}
            {!items.length && <p className="text-sm text-slate-500 py-4">No in-stock items match.</p>}
          </div>
          <input className="input mt-3" placeholder="Kitchen note (e.g. kam mirchi)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn-primary w-full mt-3 py-3" disabled={!cartLines.length} onClick={sendKot}>
            Send KOT • {cartLines.reduce((s, l) => s + l.qty, 0)} items • {inr(cartLines.reduce((s, l) => s + l.qty * l.price, 0))}
          </button>
        </div>
      )}

      {tab === 'pay' && (
        <div className="space-y-4">
          <div>
            <p className="label">Payment mode</p>
            <div className="grid grid-cols-3 gap-2 mt-1">
              {(['UPI', 'Cash', 'Card'] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={`border-2 rounded-2xl py-3 font-black text-sm ${mode === m ? 'border-brand bg-orange-50' : 'border-slate-200'}`}>{m}</button>
              ))}
            </div>
          </div>
          {guest && r.loyalty.enabled && (
            <div>
              <p className="label">Redeem points ({guest.points} available, max {bill.maxPts} on this bill)</p>
              <div className="flex items-center gap-3 mt-1">
                <input type="range" className="flex-1 accent-orange-500" min={0} max={bill.maxPts} step={r.loyalty.redeemPoints} value={Math.min(pts, bill.maxPts)} onChange={(e) => setPts(Number(e.target.value))} disabled={!bill.maxPts} />
                <b className="w-28 text-right text-sm">{bill.pointsRedeemed} pts = {inr(bill.discount)}</b>
              </div>
            </div>
          )}
          <div>
            <p className="label">Tip</p>
            <div className="flex gap-2 mt-1 flex-wrap">
              {[0, 5, 10].map((p) => (
                <button key={p} onClick={() => setTip(Math.round((bill.total * p) / 100))} className={`flex-1 py-2 rounded-full font-black border ${tip === Math.round((bill.total * p) / 100) ? 'bg-brand text-white border-brand' : ''}`}>{p}%</button>
              ))}
              <input className="input w-28" type="number" min={0} placeholder="₹ tip" value={tip || ''} onChange={(e) => setTip(Number(e.target.value))} />
            </div>
          </div>
          <div className="bg-orange-50 rounded-2xl p-3 text-sm space-y-1">
            <div className="flex justify-between"><span>Bill total (incl. GST)</span><span>{inr(bill.total)}</span></div>
            {bill.discount > 0 && <div className="flex justify-between text-green-700 font-bold"><span>Points discount</span><span>-{inr(bill.discount)}</span></div>}
            {bill.tip > 0 && <div className="flex justify-between"><span>Tip</span><span>{inr(bill.tip)}</span></div>}
            <div className="flex justify-between font-black text-xl border-t pt-1"><span>Collect</span><span>{inr(bill.payable)}</span></div>
            {bill.earned > 0 && <p className="text-xs text-slate-600">{guest?.name} earns ⭐ {bill.earned} points</p>}
          </div>
          {mode === 'UPI' && r.upiId && (
            <div className="flex items-center gap-3 border rounded-2xl p-3">
              <QR value={`upi://pay?pa=${r.upiId}&pn=${encodeURIComponent(r.upiName || r.name)}&am=${bill.payable.toFixed(2)}&cu=INR&tn=Table%20${n}`} size={110} />
              <p className="text-sm text-slate-600">Guest can scan this UPI QR with any app. Amount is pre-filled: <b>{inr(bill.payable)}</b> to <b>{r.upiId}</b>.</p>
            </div>
          )}
          {mode === 'UPI' && !r.upiId && <p className="text-xs text-amber-700 bg-amber-50 rounded-xl p-2">Add your UPI ID in Settings to show a payment QR here.</p>}
          <button className="btn-green w-full py-3.5 text-base" onClick={settle}>✓ Mark paid {inr(bill.payable)} ({mode})</button>
        </div>
      )}

      {tab === 'qr' && (
        <div className="text-center">
          <div className="inline-block border-4 border-slate-900 rounded-3xl p-4"><QR value={tableUrl(r.slug, n, t.qrToken)} size={200} /></div>
          <p className="font-black mt-2">Table {n} • {r.name}</p>
          <p className="text-xs text-slate-500 break-all">{tableUrl(r.slug, n, t.qrToken)}</p>
          <div className="flex gap-2 justify-center mt-3">
            <a href={tableUrl(r.slug, n, t.qrToken)} target="_blank" rel="noreferrer" className="btn-ghost">Open guest view ↗</a>
            <button className="btn-dark" onClick={() => navigator.clipboard?.writeText(tableUrl(r.slug, n, t.qrToken)).then(() => toast('Link copied'))}>Copy link</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
