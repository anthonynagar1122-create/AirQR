import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageTitle, Stat, useAction } from '../../components/ui';
import { ago, inr } from '../../lib/format';
import { adjustPoints, pointsToRupees } from '../../services/ops';
import { useApp } from './ctx';

export default function Loyalty() {
  const { data, restaurant: r, mutate, can } = useApp();
  const run = useAction();
  const L = r.loyalty;
  const [guestId, setGuestId] = useState(data.guests[0]?.id ?? '');
  const [points, setPoints] = useState(L.redeemPoints);
  const [reason, setReason] = useState('');
  const g = data.guests.find((x) => x.id === guestId);
  const outstanding = data.guests.reduce((s, x) => s + x.points, 0);
  const issued = data.pointsTx.filter((p) => p.delta > 0).reduce((s, p) => s + p.delta, 0);
  const redeemed = -data.pointsTx.filter((p) => p.delta < 0).reduce((s, p) => s + p.delta, 0);
  const top = [...data.guests].sort((a, b) => b.points - a.points).slice(0, 5);

  const redeem = () => run(async () => {
    if (!g) throw new Error('Pick a guest');
    if (points <= 0 || points % L.redeemPoints !== 0) throw new Error(`Redeem in multiples of ${L.redeemPoints} points`);
    await mutate((d) => adjustPoints(d, g.id, -points, `Redeemed ${inr(pointsToRupees(points, L))} off${reason ? ` — ${reason}` : ''}`));
  }, `${points} pts redeemed = ${inr(pointsToRupees(points, L))} off ✓`);
  const grant = () => run(async () => {
    if (!g) throw new Error('Pick a guest');
    if (points <= 0) throw new Error('Enter points');
    await mutate((d) => adjustPoints(d, g.id, points, reason || 'Manual bonus'));
  }, `+${points} pts to ${g?.name}`);

  return (
    <div>
      <PageTitle title="Loyalty" sub={L.enabled ? 'Points are earned and redeemed automatically on every bill.' : 'Loyalty is switched off.'} />
      <div className="bg-slate-900 text-white rounded-[28px] p-5 flex flex-wrap justify-between gap-3 items-center">
        <div>
          <h3 className="font-black text-lg">⭐ Your rules</h3>
          <p className="text-slate-300 text-sm mt-1">
            ₹1 = {L.pointsPerRupee} point{L.pointsPerRupee === 1 ? '' : 's'} • {L.redeemPoints} pts = {inr(L.redeemValue)} off • up to {L.maxRedeemPercent}% of a bill • Birthday +{L.birthdayBonus} pts • Lapsed after {L.lapsedAfterDays} days
          </p>
        </div>
        {can('owner') && <Link to="/app/settings#loyalty" className="btn bg-white text-slate-900">Edit rules</Link>}
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <Stat label="Points outstanding" value={outstanding.toLocaleString('en-IN')} sub={`Liability ≈ ${inr(pointsToRupees(outstanding, L))}`} />
        <Stat label="Issued (all time)" value={issued.toLocaleString('en-IN')} />
        <Stat label="Redeemed (all time)" value={redeemed.toLocaleString('en-IN')} />
        <Stat label="Members" value={data.guests.filter((x) => x.points > 0).length} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4 mt-4">
        <div className="card p-5">
          <p className="font-black">Redeem or grant points</p>
          <div className="flex flex-wrap gap-2 mt-3">
            <select className="input flex-1 min-w-[180px]" value={guestId} onChange={(e) => setGuestId(e.target.value)}>
              {data.guests.map((x) => <option key={x.id} value={x.id}>{x.name} • {x.points} pts</option>)}
            </select>
            <input className="input w-32" type="number" step={L.redeemPoints} min={0} value={points} onChange={(e) => setPoints(Number(e.target.value))} />
          </div>
          <input className="input mt-2" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex gap-2 mt-3">
            <button className="btn-primary flex-1" onClick={redeem}>Redeem → {inr(pointsToRupees(points, L))} off</button>
            <button className="btn-dark flex-1" onClick={grant}>Grant bonus</button>
          </div>
          {g && <p className="text-xs text-slate-500 mt-2">{g.name} has {g.points} pts (worth {inr(pointsToRupees(g.points, L))}).</p>}

          <p className="font-black mt-6">Top members</p>
          <div className="space-y-1 mt-2">
            {top.map((x, i) => <div key={x.id} className="flex justify-between text-sm"><span>{i + 1}. {x.name}</span><b>{x.points} pts</b></div>)}
          </div>
        </div>
        <div className="card p-5">
          <h3 className="font-black">Recent transactions</h3>
          <div className="space-y-2 mt-2 max-h-[420px] overflow-y-auto">
            {data.pointsTx.slice(0, 50).map((p) => (
              <div key={p.id} className="flex justify-between text-sm border-b pb-2 gap-2">
                <span className="min-w-0">{p.guestName} • {p.label} • <span className="text-slate-400">{ago(p.createdAt)}</span></span>
                <b className={p.delta >= 0 ? 'text-green-600' : 'text-red-500'}>{p.delta > 0 ? '+' : ''}{p.delta}</b>
              </div>
            ))}
            {!data.pointsTx.length && <p className="text-sm text-slate-500">No transactions yet.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
