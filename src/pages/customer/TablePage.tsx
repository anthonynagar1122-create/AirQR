import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Modal, STATUS, VegDot, useAction, useToast } from '../../components/ui';
import { inr, upiLink, uid } from '../../lib/format';
import type { Guest, OrderLine, Restaurant, RestaurantData } from '../../lib/types';
import { db } from '../../services/db';
import { addToTable, callWaiter, computeBill, findOrCreateGuest, seatGuest } from '../../services/ops';
import NotFound from '../NotFound';

const guestKey = (rid: string) => `airqr:guest:${rid}`;

export default function TablePage() {
  const { slug = '', table = '' } = useParams();
  const n = Number(table);
  const run = useAction();
  const toast = useToast();
  const [r, setR] = useState<Restaurant | null | undefined>(undefined);
  const [d, setD] = useState<RestaurantData | null>(null);
  const [guestId, setGuestId] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cat, setCat] = useState('All');
  const [vegOnly, setVegOnly] = useState(false);
  const [q, setQ] = useState('');
  const [note, setNote] = useState('');
  const [join, setJoin] = useState({ name: '', phone: '' });
  const [skipJoin, setSkipJoin] = useState(false);
  const [usePoints, setUsePoints] = useState(true);
  const [tipPct, setTipPct] = useState(0);
  const [split, setSplit] = useState(1);
  const [paidAt, setPaidAt] = useState<number | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [rated, setRated] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    let unsub = () => {};
    (async () => {
      const rest = await db.getRestaurantBySlug(slug);
      if (!alive) return;
      setR(rest);
      if (!rest) return;
      setGuestId(localStorage.getItem(guestKey(rest.id)));
      const load = async () => {
        const [rr, dd] = await Promise.all([db.getRestaurant(rest.id), db.getData(rest.id)]);
        if (alive) { setR(rr); setD(dd); }
      };
      await load();
      unsub = db.subscribe(rest.id, load);
    })();
    return () => { alive = false; unsub(); };
  }, [slug]);

  const t = d?.tables.find((x) => x.number === n);
  const guest: Guest | undefined = guestId ? d?.guests.find((g) => g.id === guestId) : undefined;
  const tableGuest = t?.guestId ? d?.guests.find((g) => g.id === t.guestId) : undefined;
  const billGuest = tableGuest ?? guest;
  const menu = useMemo(() => (d?.menu ?? []).filter((m) => m.inStock && (!vegOnly || m.veg) && (cat === 'All' || m.category === cat) && m.name.toLowerCase().includes(q.toLowerCase())), [d, vegOnly, cat, q]);
  const cats = useMemo(() => ['All', ...new Set((d?.menu ?? []).filter((m) => m.inStock).map((m) => m.category))], [d]);

  useEffect(() => {
    if (r) document.title = `${r.name} · Table ${n}`;
  }, [r, n]);

  // Staff confirmed our payment → table moved on.
  const confirmed = paidAt !== null && t && t.status !== 'payment_pending' && t.status !== 'bill_sent';

  if (r === undefined) return <div className="min-h-dvh grid place-items-center font-black text-slate-400">Loading menu…</div>;
  if (!r) return <NotFound message="We couldn't find this restaurant. If you are testing AirQR in local mode, open guest links on the same device as the restaurant login — cloud sync comes with Firebase." />;
  if (!d) return <div className="min-h-dvh grid place-items-center font-black text-slate-400">Loading menu…</div>;
  if (!t) return <NotFound message={`Table ${table} doesn't exist at ${r.name}. Please ask the staff for help.`} />;

  const cartLines: OrderLine[] = Object.entries(cart).filter(([, qty]) => qty > 0).map(([id, qty]) => {
    const m = d.menu.find((x) => x.id === id)!;
    return { itemId: id, name: m.name, price: m.price, qty };
  }).filter((l) => l.name);
  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);
  const cartTotal = cartLines.reduce((s, l) => s + l.qty * l.price, 0);
  const preBill = computeBill(t, r, billGuest, Number.MAX_SAFE_INTEGER, 0);
  const tip = Math.round((preBill.total * tipPct) / 100);
  const bill = computeBill(t, r, billGuest, usePoints ? preBill.maxPts : 0, tip);
  const billMode = t.status === 'bill_sent' || t.status === 'payment_pending';

  const identify = () => run(async () => {
    const g = await db.mutate(r.id, (x) => {
      const g = findOrCreateGuest(x, join.name, join.phone);
      seatGuest(x, n, g);
      return g;
    });
    localStorage.setItem(guestKey(r.id), g.id);
    setGuestId(g.id);
  }, 'Welcome! Your points will be added automatically ⭐');

  const placeOrder = async () => {
    const k = await run(() => db.mutate(r.id, (x) => {
      if (guest) seatGuest(x, n, x.guests.find((g) => g.id === guest.id));
      return addToTable(x, n, cartLines, 'customer', note);
    }));
    if (k) { setCart({}); setNote(''); setCartOpen(false); toast('Order sent to the kitchen 👨‍🍳'); }
  };
  const repeatUsual = () => {
    if (!guest?.usual.length) return;
    const next: Record<string, number> = { ...cart };
    guest.usual.forEach((l) => { if (d.menu.some((m) => m.id === l.itemId && m.inStock)) next[l.itemId] = (next[l.itemId] ?? 0) + l.qty; });
    setCart(next);
    setCartOpen(true);
  };
  const askBill = () => run(() => db.mutate(r.id, (x) => {
    const tt = x.tables.find((y) => y.number === n)!;
    if (!tt.lines.length) throw new Error('Nothing ordered yet');
    tt.status = 'bill_sent';
  }), 'Here is your bill 🧾');
  const iPaid = () => run(async () => {
    await db.mutate(r.id, (x) => {
      const tt = x.tables.find((y) => y.number === n)!;
      tt.status = 'payment_pending';
      tt.pendingPayment = { amount: bill.payable, mode: 'UPI', pointsRedeemed: bill.pointsRedeemed, tip: bill.tip, at: Date.now() };
    });
    setPaidAt(Date.now());
  }, 'Thanks! Staff will confirm your payment in a moment.');
  const payCash = () => run(() => db.mutate(r.id, (x) => callWaiter(x, n, `Wants to pay ${inr(bill.payable)} by cash/card`)), 'A waiter is coming to collect payment 🛎️');

  const sendRating = (stars: number) => {
    setRating(stars);
    if (stars >= 4) {
      run(() => db.mutate(r.id, (x) => { x.feedback.unshift({ id: uid('f_'), guestName: billGuest?.name || 'Guest', tableNumber: n, rating: stars, comment: '', createdAt: Date.now() }); }));
      setRated(true);
    }
  };

  // Thank-you screen after staff confirms payment.
  if (confirmed) {
    return (
      <div className="min-h-dvh grid place-items-center p-4">
        <div className="card p-6 max-w-md w-full text-center">
          <div className="w-20 h-20 bg-green-500 text-white rounded-full grid place-items-center text-4xl mx-auto">✓</div>
          <h1 className="font-black text-2xl mt-3">Payment received!</h1>
          <p className="text-slate-500 text-sm">Dhanyavaad for dining at {r.name} 🙏</p>
          {guest && <p className="font-black mt-3">⭐ You now have {guest.points} points</p>}
          <p className="label mt-5">Rate your visit</p>
          <div className="flex justify-center gap-1 mt-1">
            {[1, 2, 3, 4, 5].map((i) => <button key={i} aria-label={`${i} stars`} onClick={() => !rated && sendRating(i)} className={`text-4xl ${rating >= i ? 'text-amber-400' : 'text-slate-200'}`}>★</button>)}
          </div>
          {rated && rating >= 4 && r.googleReviewUrl && <a href={r.googleReviewUrl} target="_blank" rel="noreferrer" className="btn-dark w-full mt-4 py-3">Leave a Google review ⭐</a>}
          {rating > 0 && rating <= 3 && !rated && (
            <div className="mt-3 text-left">
              <textarea className="input rounded-2xl" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Tell the owner privately — what can we improve?" />
              <button className="btn-dark w-full mt-2" onClick={() => run(async () => {
                await db.mutate(r.id, (x) => { x.feedback.unshift({ id: uid('f_'), guestName: billGuest?.name || 'Guest', tableNumber: n, rating, comment: comment.trim(), createdAt: Date.now() }); });
                setRated(true);
              }, 'Sent privately to the owner 🙏')}>Send to owner</button>
            </div>
          )}
          {rated && <p className="text-green-600 font-bold text-sm mt-3">✓ Thank you for the feedback!</p>}
          <button className="btn-primary w-full mt-5" onClick={() => { setPaidAt(null); setRating(0); setRated(false); }}>Back to menu</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh pb-28">
      <div className="max-w-3xl mx-auto px-3 pt-4">
        <div className="bg-slate-900 text-white rounded-[28px] p-5 relative overflow-hidden">
          <div className="absolute -right-6 -top-6 w-32 h-32 bg-brand rounded-full opacity-90" />
          <p className="text-orange-300 text-xs font-black tracking-widest relative">TABLE {n} • {r.name.toUpperCase()}</p>
          <h1 className="font-display text-3xl font-black mt-2 leading-tight relative">
            {guest ? <>Welcome{guest.visits ? ' back' : ''},<br />{guest.name} 🙏</> : <>Namaste 🙏<br />Order from your seat</>}
          </h1>
          {guest && (
            <div className="flex flex-wrap gap-2 mt-3 relative">
              {r.loyalty.enabled && <span className="bg-white text-slate-900 px-3 py-1.5 rounded-full text-xs font-black">⭐ {guest.points} points</span>}
              <span className="bg-brand px-3 py-1.5 rounded-full text-xs font-black">{guest.visits} visits</span>
              {guest.favourite && <span className="bg-white/15 px-3 py-1.5 rounded-full text-xs font-bold">Fav: {guest.favourite}</span>}
            </div>
          )}
          <p className="text-slate-300 text-sm mt-3 relative">{r.tagline || 'Baitho, khao, UPI se pay karo — counter pe jaane ki zaroorat nahi.'}</p>
          <div className="flex gap-2 mt-3 relative">
            <span className="chip" style={{ background: STATUS[t.status].bg, color: '#0F172A' }}>{STATUS[t.status].label}</span>
            <button onClick={() => setCallOpen(true)} className="chip bg-white text-slate-900">🛎️ Call waiter</button>
          </div>
        </div>

        {!guest && !skipJoin && r.loyalty.enabled && (
          <div className="card p-4 mt-3">
            <p className="font-black">Earn points on this bill ⭐</p>
            <p className="text-xs text-slate-500">₹1 = {r.loyalty.pointsPerRupee} pts • {r.loyalty.redeemPoints} pts = {inr(r.loyalty.redeemValue)} off next time. No app, no password.</p>
            <div className="flex flex-wrap gap-2 mt-3">
              <input className="input flex-1 min-w-[120px]" placeholder="Your name" value={join.name} onChange={(e) => setJoin({ ...join, name: e.target.value })} />
              <input className="input flex-1 min-w-[140px]" placeholder="Mobile number" inputMode="numeric" value={join.phone} onChange={(e) => setJoin({ ...join, phone: e.target.value })} />
              <button className="btn-primary" onClick={identify}>Join</button>
            </div>
            <button className="text-xs font-bold text-slate-500 mt-2" onClick={() => setSkipJoin(true)}>Skip for now</button>
          </div>
        )}

        {billMode ? (
          <div className="bg-white rounded-[28px] border-2 border-brand p-5 mt-4 shadow-xl">
            <div className="flex justify-between gap-2">
              <div>
                <p className="text-xs font-black text-brand tracking-widest">YOUR BILL</p>
                <h3 className="font-black text-2xl">Table {n}{billGuest ? ` • ${billGuest.name}` : ''}</h3>
              </div>
              <span className="chip bg-green-100 text-green-700 h-fit">● LIVE</span>
            </div>
            <div className="divide-y mt-3">
              {t.lines.map((l) => <div key={l.itemId} className="py-2 flex justify-between text-sm"><span>{l.qty}× {l.name}</span><b>{inr(l.price * l.qty)}</b></div>)}
            </div>
            <div className="text-sm space-y-1 mt-3 bg-orange-50 rounded-2xl p-3">
              <div className="flex justify-between"><span>Subtotal</span><span>{inr(bill.sub)}</span></div>
              <div className="flex justify-between"><span>GST {r.gstPercent}%</span><span>{inr(bill.gst)}</span></div>
              {bill.discount > 0 && <div className="flex justify-between text-green-700 font-bold"><span>Points ({bill.pointsRedeemed})</span><span>-{inr(bill.discount)}</span></div>}
              {bill.tip > 0 && <div className="flex justify-between"><span>Tip {tipPct}%</span><span>{inr(bill.tip)}</span></div>}
              <div className="flex justify-between font-black text-lg pt-1 border-t"><span>Total</span><span>{inr(bill.payable)}</span></div>
              {bill.earned > 0 && <p className="text-xs text-slate-600">You'll earn ⭐ {bill.earned} points on this bill</p>}
            </div>
            {preBill.maxPts > 0 && (
              <label className="flex items-center gap-2 text-sm font-bold mt-3"><input type="checkbox" checked={usePoints} onChange={(e) => setUsePoints(e.target.checked)} /> Use {preBill.maxPts} points for {inr(computeBill(t, r, billGuest, preBill.maxPts, 0).discount)} off</label>
            )}
            {t.status !== 'payment_pending' && (
              <>
                <p className="text-xs font-black mt-4 mb-2">TIP THE TEAM ❤️</p>
                <div className="flex gap-2">
                  {[0, 5, 10].map((p) => <button key={p} onClick={() => setTipPct(p)} className={`flex-1 py-2.5 rounded-full font-black border ${tipPct === p ? 'bg-brand text-white border-brand' : 'bg-white'}`}>{p}%</button>)}
                </div>
                <div className="flex items-center justify-between mt-4 gap-2">
                  <p className="font-black text-sm">Split equally?</p>
                  <div className="flex items-center gap-2">
                    <button className="w-8 h-8 rounded-full bg-slate-100 font-black" onClick={() => setSplit((s) => Math.max(1, s - 1))}>−</button>
                    <b>{split} {split === 1 ? 'person' : 'people'}</b>
                    <button className="w-8 h-8 rounded-full bg-slate-100 font-black" onClick={() => setSplit((s) => Math.min(20, s + 1))}>+</button>
                  </div>
                </div>
                {split > 1 && <p className="text-sm text-slate-600 text-right">{inr(Math.ceil(bill.payable / split))} each</p>}
                {r.upiId ? (
                  <>
                    <a href={upiLink(r.upiId, r.upiName || r.name, bill.payable, `${r.name} T${n}`)} className="btn-primary w-full mt-4 py-4 text-lg">Pay {inr(bill.payable)} with UPI</a>
                    <p className="text-xs text-slate-500 text-center mt-1">Opens PhonePe / Google Pay / Paytm. Paying to {r.upiId}</p>
                    <button className="btn-green w-full mt-3 py-3" onClick={iPaid}>✓ I've paid</button>
                  </>
                ) : <p className="text-xs text-slate-500 mt-4 text-center">UPI isn't set up here yet — please pay at the counter.</p>}
                <button className="btn-ghost w-full mt-2" onClick={payCash}>Pay by cash / card instead</button>
              </>
            )}
            {t.status === 'payment_pending' && (
              <div className="mt-4 bg-blue-50 rounded-2xl p-4 text-center">
                <div className="w-10 h-10 border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin mx-auto" />
                <p className="font-black mt-2">Waiting for staff to confirm your payment…</p>
                <p className="text-xs text-slate-500">This page updates automatically.</p>
              </div>
            )}
          </div>
        ) : (
          <>
            {t.lines.length > 0 && (
              <div className="card p-4 mt-4">
                <div className="flex justify-between items-center">
                  <p className="font-black">🧾 Ordered so far</p>
                  <b>{inr(preBill.total)}</b>
                </div>
                <p className="text-sm text-slate-600 mt-1">{t.lines.map((l) => `${l.qty}× ${l.name}`).join(', ')}</p>
                <button className="btn-dark w-full mt-3" onClick={askBill}>Get bill</button>
              </div>
            )}
            {guest && guest.usual.length > 0 && (
              <button onClick={repeatUsual} className="w-full card p-4 mt-3 text-left flex justify-between items-center hover:border-brand">
                <span><b>↻ Repeat my usual</b><br /><span className="text-sm text-slate-500">{guest.usual.map((l) => `${l.qty}× ${l.name}`).join(', ')}</span></span>
                <span className="text-brand font-black">Add</span>
              </button>
            )}
            <div className="flex items-center gap-2 mt-5">
              <h2 className="font-black text-xl flex-1">Menu</h2>
              <label className="text-xs font-bold flex items-center gap-1"><input type="checkbox" checked={vegOnly} onChange={(e) => setVegOnly(e.target.checked)} /> Veg only</label>
            </div>
            <input className="input mt-2" placeholder="Search dishes…" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="flex gap-2 overflow-x-auto no-scrollbar mt-2 pb-1">
              {cats.map((c) => <button key={c} onClick={() => setCat(c)} className={`whitespace-nowrap px-3 py-2 rounded-full text-xs font-black border ${cat === c ? 'bg-slate-900 text-white border-slate-900' : 'bg-white'}`}>{c}</button>)}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
              {menu.map((m) => (
                <div key={m.id} className="card p-4 flex flex-col">
                  <div className="flex justify-between"><span className="text-3xl">{m.emoji}</span><VegDot veg={m.veg} /></div>
                  <p className="font-black mt-2 leading-tight">{m.name}</p>
                  {m.popular && <span className="chip bg-orange-100 text-brand w-fit mt-1">Bestseller</span>}
                  {m.description && <p className="text-xs text-slate-500 mt-1 line-clamp-2">{m.description}</p>}
                  <div className="flex justify-between items-center mt-auto pt-3">
                    <b>{inr(m.price)}</b>
                    {cart[m.id] ? (
                      <div className="flex items-center gap-1.5">
                        <button className="w-7 h-7 rounded-full bg-slate-100 font-black" aria-label={`Remove ${m.name}`} onClick={() => setCart((c) => ({ ...c, [m.id]: c[m.id] - 1 }))}>−</button>
                        <b>{cart[m.id]}</b>
                        <button className="w-7 h-7 rounded-full bg-brand text-white font-black" aria-label={`Add ${m.name}`} onClick={() => setCart((c) => ({ ...c, [m.id]: c[m.id] + 1 }))}>+</button>
                      </div>
                    ) : <button className="btn-primary px-4 py-1.5 text-xs" onClick={() => setCart((c) => ({ ...c, [m.id]: 1 }))}>+ ADD</button>}
                  </div>
                </div>
              ))}
            </div>
            {!menu.length && <p className="text-sm text-slate-500 mt-4 text-center">No dishes match.</p>}
          </>
        )}
        <p className="text-center text-[11px] text-slate-400 mt-8">Powered by AirQR</p>
      </div>

      {cartCount > 0 && !billMode && (
        <div className="fixed bottom-0 inset-x-0 p-3 z-40">
          <button onClick={() => setCartOpen(true)} className="max-w-3xl mx-auto w-full flex justify-between items-center bg-brand text-white rounded-full px-5 py-4 font-black shadow-xl">
            <span>{cartCount} item{cartCount > 1 ? 's' : ''} • {inr(cartTotal)}</span><span>Review order →</span>
          </button>
        </div>
      )}

      <Modal open={cartOpen} onClose={() => setCartOpen(false)} title="Your order">
        <div className="divide-y">
          {cartLines.map((l) => (
            <div key={l.itemId} className="py-2 flex justify-between items-center text-sm">
              <span className="font-bold">{l.name}</span>
              <div className="flex items-center gap-2">
                <button className="w-7 h-7 rounded-full bg-slate-100 font-black" onClick={() => setCart((c) => ({ ...c, [l.itemId]: c[l.itemId] - 1 }))}>−</button>
                <b>{l.qty}</b>
                <button className="w-7 h-7 rounded-full bg-brand text-white font-black" onClick={() => setCart((c) => ({ ...c, [l.itemId]: c[l.itemId] + 1 }))}>+</button>
                <b className="w-14 text-right">{inr(l.qty * l.price)}</b>
              </div>
            </div>
          ))}
        </div>
        <input className="input mt-3" placeholder="Note for the kitchen (e.g. kam mirchi)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn-primary w-full mt-3 py-3.5 text-base" disabled={!cartLines.length} onClick={placeOrder}>Place order • {inr(cartTotal)}</button>
        <p className="text-xs text-slate-500 text-center mt-2">+ {r.gstPercent}% GST on the final bill</p>
      </Modal>

      <Modal open={callOpen} onClose={() => setCallOpen(false)} title="Call waiter">
        <div className="grid grid-cols-2 gap-2">
          {['Needs water 💧', 'Extra chutney / sauce', 'Cutlery / napkins', 'Clean the table', 'Need help'].map((m) => (
            <button key={m} className="btn-ghost py-3" onClick={async () => {
              await run(() => db.mutate(r.id, (x) => callWaiter(x, n, m)), 'Waiter called — coming right away 🛎️');
              setCallOpen(false);
            }}>{m}</button>
          ))}
        </div>
      </Modal>
    </div>
  );
}
