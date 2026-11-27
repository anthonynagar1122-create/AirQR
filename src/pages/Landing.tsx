import { Link, useNavigate } from 'react-router-dom';
import { Logo, useAction } from '../components/ui';
import { useSession } from '../lib/session';
import { openDemo } from '../services/auth';
import { demoEnabled } from '../services/firebase';

const FEATURES = [
  ['▦', 'QR table ordering', 'Guests scan the table QR, browse your live menu and order from their seat. Orders go straight to the kitchen as KOTs.'],
  ['🧾', 'Live bill + UPI pay', 'Running bill with GST, points discount, tips and split bill. Guests pay with PhonePe, Google Pay or Paytm.'],
  ['👥', 'Guest CRM', 'Every regular remembered — visits, spend, favourite dish, notes like “kam mirchi”, birthdays and lapsed guests.'],
  ['⭐', 'Loyalty points', 'Your own rules: points per ₹, redemption value, birthday bonus. Auto-applied on the bill.'],
  ['💬', 'WhatsApp win-back', 'Send “We miss you” and festival offers to lapsed, VIP or birthday guests in one tap.'],
  ['📈', 'Reports', 'Daily sales, UPI vs cash, top dishes, GST collected, staff performance and review ratings.'],
];

export default function Landing() {
  const { user, refresh } = useSession();
  const nav = useNavigate();
  const run = useAction();
  const demo = async () => {
    const u = await run(openDemo);
    if (u) { await refresh(); nav('/app/dashboard'); }
  };
  return (
    <div className="min-h-dvh">
      <header className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
        <Logo />
        <div className="flex gap-2">
          {user ? (
            <Link to="/app" className="btn-dark">Open dashboard →</Link>
          ) : (
            <>
              <Link to="/login" className="btn-ghost">Log in</Link>
              <Link to="/register" className="btn-primary">Register restaurant</Link>
            </>
          )}
        </div>
      </header>

      <section className="max-w-6xl mx-auto px-4 pt-8 pb-12 grid lg:grid-cols-2 gap-8 items-center">
        <div>
          <span className="chip bg-orange-100 text-brand">For cafes & restaurants in India</span>
          <h1 className="font-display text-4xl sm:text-6xl font-black leading-[1.02] mt-3">
            Har regular <span className="text-brand">yaad rahe.</span>
          </h1>
          <p className="text-slate-600 text-lg mt-4 max-w-xl">
            AirQR is the complete restaurant OS — QR ordering, kitchen tickets, live billing, UPI payments,
            loyalty and a guest CRM that brings lapsed regulars back.
          </p>
          <div className="flex flex-wrap gap-2 mt-6">
            <Link to="/register" className="btn-primary text-base px-6 py-3.5">Register your restaurant</Link>
            {demoEnabled && <button onClick={demo} className="btn-dark text-base px-6 py-3.5">Try the live demo</button>}
          </div>
          <p className="text-xs text-slate-500 mt-3">Accounts are only for registered cafes and restaurants. Guests never need an account — they just scan.</p>
        </div>
        <div className="bg-slate-900 text-white rounded-[32px] p-6 relative overflow-hidden">
          <div className="absolute -right-8 -top-8 w-40 h-40 bg-brand rounded-full opacity-90" />
          <p className="text-orange-300 text-xs font-black tracking-widest relative">TABLE 4 • UDUPI SAGAR</p>
          <p className="font-display text-3xl font-black mt-2 relative">Welcome back,<br />Sharma Uncle 🙏</p>
          <div className="flex flex-wrap gap-2 mt-4 relative">
            <span className="bg-white text-slate-900 px-3 py-1.5 rounded-full text-xs font-black">⭐ 450 points</span>
            <span className="bg-brand px-3 py-1.5 rounded-full text-xs font-black">38 visits</span>
            <span className="bg-white/15 px-3 py-1.5 rounded-full text-xs font-bold">Usual: Masala Dosa + Filter Coffee</span>
          </div>
          <div className="bg-white text-slate-900 rounded-2xl p-4 mt-5 text-sm relative">
            <div className="flex justify-between"><span>2× Masala Dosa</span><b>₹240</b></div>
            <div className="flex justify-between"><span>1× Filter Coffee</span><b>₹60</b></div>
            <div className="flex justify-between text-green-700 font-bold mt-1"><span>Points discount</span><span>-₹40</span></div>
            <div className="flex justify-between font-black text-lg border-t mt-2 pt-2"><span>Pay with UPI</span><span>₹275</span></div>
          </div>
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 pb-14">
        <h2 className="font-display text-3xl font-black">Everything on one screen</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-5">
          {FEATURES.map(([icon, title, body]) => (
            <div key={title} className="card p-5">
              <div className="text-3xl">{icon}</div>
              <p className="font-black mt-2">{title}</p>
              <p className="text-sm text-slate-600 mt-1">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="max-w-6xl mx-auto px-4 pb-16">
        <div className="card p-6 grid md:grid-cols-3 gap-5">
          {[
            ['1', 'Register', 'Create your restaurant account with your business details.'],
            ['2', 'Print table QRs', 'Set up menu and tables, then print a QR for each table.'],
            ['3', 'Add your staff', 'Owner, manager, waiter and kitchen logins with the right access.'],
          ].map(([n, t, b]) => (
            <div key={n}>
              <div className="w-9 h-9 rounded-full bg-brand text-white grid place-items-center font-black">{n}</div>
              <p className="font-black mt-2">{t}</p>
              <p className="text-sm text-slate-600">{b}</p>
            </div>
          ))}
        </div>
      </section>
      <footer className="text-center text-xs text-slate-500 pb-8">© {new Date().getFullYear()} AirQR · Complete Restaurant OS</footer>
    </div>
  );
}
